"""Owner-only frozen trial export. No collection endpoints, retries or redirects.
Standard library; hosted tests inject a synthetic transport. Never use in CI with real data.
"""
import argparse
import getpass
import hashlib
import json
import os
import pathlib
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

ORIGIN = "https://nexus-collector-n1.dotsthewarlock.workers.dev"
MIB = 1048576
BODY_CAP = 8_000_000
RAW_CAP = 240 * MIB
META_CAP = 160 * MIB  # archive projections and repeated metadata, not DO storage
REQUEST_CAP = 6000
REF_CAP = 4096
COMPACT_CAP = 40000
SECONDS = 3600
SOURCES = {"cbp", "cbsa", "dwt", "cbsa_hours", "ontario511", "ontario511_construction",
           "ontario511_road_conditions", "ontario511_alerts"}
REASONS = {"complete", "not_read", "incomplete", "oversize", "sensitive_omitted",
           "capacity_omitted", "permission_omitted", "inactive", "storage_unavailable"}
CORE = ("trial", "source", "sequence", "attempt", "revision", "run", "started", "received",
        "bytes", "http", "transport", "normalization", "parser", "committed", "snapshot_at",
        "parse_at", "reason", "hash")

class ExportError(Exception):
    pass

def require(ok, message):
    if not ok:
        raise ExportError(message)

def integer(x):
    return type(x) is int and 0 <= x <= 2**53-1

def hexid(x, n):
    return isinstance(x, str) and re.fullmatch("[0-9a-f]{%d}" % n, x) is not None

def json_bytes(value):
    return json.dumps(value, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode()

def decode(data):
    try:
        return json.loads(data)
    except (ValueError, UnicodeError):
        raise ExportError("invalid JSON response") from None

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def transport(token):
    require(re.fullmatch(r"[A-Za-z0-9_-]{43,128}", token) is not None, "invalid token")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    def get(path, cap, timeout):
        require(path.startswith("/diagnostics/source"), "invalid export path")
        request = urllib.request.Request(ORIGIN + path, method="GET", headers={
            "Authorization": "Bearer " + token, "Accept-Encoding": "identity",
            "Cache-Control": "no-store"})
        try:
            with opener.open(request, timeout=timeout) as response:
                require(response.status == 200 and response.url == ORIGIN + path, "unexpected export response")
                require(response.headers.get("Content-Encoding", "identity") == "identity", "unexpected encoding")
                deadline = time.monotonic() + timeout
                parts = bytearray()
                while len(parts) <= cap:
                    require(time.monotonic() < deadline, "response deadline")
                    block = response.read(min(65536, cap+1-len(parts)))
                    if not block:
                        break
                    parts.extend(block)
                require(len(parts) <= cap, "response exceeds bound")
                return bytes(parts)
        except (OSError, urllib.error.URLError):
            raise ExportError("private export request failed; stopped without retry") from None
    return get

def validate_trial(t, expected, now):
    require(isinstance(t, dict) and t.get("id") == expected and hexid(expected, 40), "trial identity mismatch")
    start = t.get("start")
    require(integer(start) and t.get("end") == start + 48*3600000 and
            t.get("expires") == start + 9*86400000 and integer(t["expires"]), "invalid trial clocks")
    ss = t.get("sources")
    require(isinstance(ss, list) and 0 < len(ss) <= 8 and all(isinstance(s,str) and s in SOURCES for s in ss)
            and len(set(ss)) == len(ss), "invalid trial source list")
    require(t["end"] <= now < t["expires"], "export requires frozen, unexpired trial")
    return t

def entry(e, trial, compact):
    require(isinstance(e, dict) and integer(e.get("id")) and e["id"] > 0 and isinstance(e.get("meta"), dict),
            "invalid export entry")
    m = e["meta"]
    s = m.get("source")
    require(isinstance(s,str) and s in SOURCES and m.get("trial") == trial["id"] and
            integer(m.get("sequence")) and m["sequence"] > 0 and integer(m.get("attempt")) and
            1 <= m["attempt"] <= (2 if s == "cbsa" else 1) and hexid(m.get("revision"),40) and
            isinstance(m.get("run"),str) and re.fullmatch(r"[0-9]{1,20}",m["run"]) and
            integer(m.get("started")) and integer(m.get("received")) and m["received"] >= m["started"] and
            integer(m.get("bytes")) and isinstance(m.get("reason"),str) and m["reason"] in REASONS, "invalid capture identity")
    if m["reason"] == "complete":
        require(hexid(m.get("hash"),64) and m["bytes"] <= BODY_CAP and s in trial["sources"], "invalid complete body")
    else:
        require(m.get("hash") is None, "omitted capture contains body identity")
    if not compact:
        require(m.get("schema") == "nexus-source-capture-v2" and s in trial["sources"] and
                trial["start"] <= m["started"] < trial["end"] and m["received"] < trial["end"], "manifest outside trial")
    return m

def export_dataset(get, expected, output, clock=time.time, monotonic=time.monotonic):
    """One explicit export, frozen trial only; atomic final ZIP, fail closed on gaps/corruption."""
    require(hexid(expected,40), "invalid expected trial ID")
    output = pathlib.Path(output)
    require(output.suffix.lower() == ".zip" and not output.exists(), "new .zip output required")
    start = monotonic()
    requests = raw_bytes = meta_bytes = 0
    trial = None
    capture = {}
    compact_seen = set()
    samples = {}
    selected = 0
    compact_scanned = 0
    def request(path, limit):
        nonlocal requests
        require(requests < REQUEST_CAP and monotonic()-start < SECONDS, "export request/time ceiling")
        if trial:
            require(clock()*1000 < trial["expires"], "trial expired")
        requests += 1
        data = get(path, limit, min(15, max(1, SECONDS-(monotonic()-start))))
        require(isinstance(data, bytes) and len(data) <= limit, "response byte ceiling")
        return data
    fd, tmp = tempfile.mkstemp(prefix=".nexus-private-", suffix=".zip", dir=output.parent)
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED) as z:
            def write_meta(name, value):
                nonlocal meta_bytes
                data = json_bytes(value)
                require(meta_bytes+len(data) <= META_CAP, "archive metadata ceiling")
                z.writestr(name, data)
                meta_bytes += len(data)
            def pages(compact):
                nonlocal trial, compact_scanned
                after = 0
                path = "/diagnostics/source" + ("/compact" if compact else "")
                schema = "nexus-source-" + ("compact" if compact else "manifest") + "-v2"
                for page in range((COMPACT_CAP if compact else REF_CAP)+1):
                    b = decode(request(path+"?after="+str(after), MIB))
                    require(isinstance(b,dict) and b.get("schema")==schema, "unexpected page schema")
                    t = validate_trial(b.get("trial"), expected, clock()*1000)
                    require(trial is None or t == trial, "trial changed during export")
                    trial = t
                    es = b.get("entries")
                    require(isinstance(es,list) and len(es) <= (32 if compact else 16), "page size")
                    if not es:
                        require(b.get("next_after") is None, "invalid terminal cursor")
                        return
                    keep = []
                    for e in es:
                        m = entry(e,trial,compact)
                        require(e["id"] > after, "nonadvancing or reordered cursor")
                        after = e["id"]
                        k = (m["source"],m["sequence"],m["attempt"])
                        core = tuple(m.get(c) for c in CORE)
                        if compact:
                            compact_scanned += 1
                            require(compact_scanned <= COMPACT_CAP, "compact row ceiling")
                            if not trial["start"] <= m["started"] < trial["end"]:
                                continue
                            require(k not in compact_seen, "duplicate compact identity")
                            compact_seen.add(k)
                            if k in capture:
                                require(core == capture[k], "manifest/compact conflict")
                            else:
                                require(m["reason"] != "complete", "complete capture missing from manifest")
                        else:
                            require(k not in capture and len(capture) < REF_CAP, "duplicate or excess manifest identity")
                            capture[k] = core
                            if m["reason"]=="complete":
                                sample=(m["source"],m["hash"])
                                require(sample not in samples or samples[sample]==m["bytes"], "body size conflict")
                                samples[sample]=m["bytes"]
                        keep.append(e)
                    require(b.get("next_after")==after, "cursor mismatch")
                    if keep:
                        # Preserve the exact returned page identity and selected rows.
                        write_meta(("compact" if compact else "manifests")+"/%05d.json"%page,
                                   {"schema":schema,"trial":trial,"entries":keep,"next_after":after})
                raise ExportError("page ceiling")
            pages(False)
            pages(True)
            require(set(capture).issubset(compact_seen), "manifest missing compact accounting")
            require(sum(samples.values()) <= RAW_CAP, "raw archive ceiling")
            for (source, digest), length in sorted(samples.items()):
                sha = hashlib.sha256()
                for part in range(max(1,(length+MIB-1)//MIB)):
                    expected_len = min(MIB,max(0,length-part*MIB))
                    q = urllib.parse.urlencode({"source":source,"hash":digest,"part":part})
                    b = request("/diagnostics/source/chunk?"+q,MIB)
                    require(len(b)==expected_len, "chunk length mismatch")
                    sha.update(b)
                    z.writestr("bodies/"+source+"-"+digest+"-"+str(part)+".bin",b)
                    raw_bytes += len(b)
                require(sha.hexdigest()==digest,"body fingerprint mismatch")
            require(clock()*1000 < trial["expires"], "trial expired before completion")
            require(monotonic()-start < SECONDS, "export deadline")
            selected=len(compact_seen)
            index={"schema":"nexus-discovery-dataset-v1","trial":trial,"manifest_records":len(capture),
                   "compact_trial_records":selected,"compact_scanned":compact_scanned,"distinct_bodies":len(samples),
                   "raw_bytes":raw_bytes,"requests":requests,
                   "limitations":"Retained records only; compare compact attempts with exact normalized public evidence for missing storage/attempts. No claim of complete provider coverage. Owner-private, unencrypted ZIP."}
            write_meta("index.json",index)
        require(os.path.getsize(tmp) <= RAW_CAP+META_CAP+4*MIB,"ZIP physical byte ceiling")
        # Hard-link publication is atomic and refuses to replace an existing path.
        os.link(tmp,output)
        return index
    finally:
        os.unlink(tmp)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--trial",required=True,help="exact authorized immutable trial ID")
    p.add_argument("--output",required=True,help="new private ZIP path")
    args=p.parse_args()
    try:
        require(sys.stdin.isatty(),"interactive private terminal required")
        token=getpass.getpass("Owner discovery bearer token (not echoed): ")
        result=export_dataset(transport(token),args.trial,args.output)
        print("Verified private export:",result["manifest_records"],"references,",result["distinct_bodies"],"bodies,",result["raw_bytes"],"bytes")
    except ExportError as e:
        print("Export stopped:",e,file=sys.stderr)
        return 1
    except Exception:
        print("Export stopped: local output or transport failure.",file=sys.stderr)
        return 1
    return 0
if __name__=="__main__":
    sys.exit(main())
