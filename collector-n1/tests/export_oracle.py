"""Existing capture schema and allowlisted static package, synthetic only."""
from pathlib import Path
import hashlib, json, subprocess, tempfile, sys
from datetime import datetime, timezone
import importlib.util
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from scripts import capture_history, validate_snapshot
spec=importlib.util.spec_from_file_location('pack',ROOT/'collector-n1/tools/package-static.py')
pack=importlib.util.module_from_spec(spec);spec.loader.exec_module(pack)
v=json.loads(subprocess.check_output(['node','collector-n1/tests/export-fixture.mjs'],cwd=ROOT,text=True))
validate_snapshot.validate(v['snapshot'])
feed=v['feed']; assert len(feed['entries'])==1
e=feed['entries'][0]; row=capture_history.entry(e['collection'],e['publication'],e['attempt'])
assert row is not None and row['publication'] is None
assert row['collection']['sources']['cbp']['request_count']==1
assert row['collection']['sources']['cbp']['attempts'][0]['duration_ms'] is None
normalized=json.loads(capture_history.pack([e],datetime.now(timezone.utc),'partial',None))
assert len(normalized['entries'])==1
with tempfile.TemporaryDirectory() as tmp:
    p=Path(tmp); fallback=p/'fallback.json'; history=p/'history.json'
    fallback.write_text(json.dumps(v['snapshot']));history.write_text(json.dumps(feed))
    h=lambda path:hashlib.sha256(path.read_bytes()).hexdigest()
    try: pack.package(p/'bad',fallback,'0'*64,history,h(history))
    except ValueError: pass
    else: raise AssertionError('bad fallback hash accepted')
    count=pack.package(p/'site',fallback,h(fallback),history,h(history))
    assert (p/'site/data/live.json').read_bytes()==fallback.read_bytes()
    assert (p/'site/data/capture-history.json').read_bytes()==history.read_bytes()
    assert (p/'site/modules/collector-transport.mjs').is_file() and (p/'site/modules/collector-endpoint.mjs').is_file()
    assert not (p/'site/collector-n1').exists() and not (p/'site/.github').exists()
print('PASS existing capture reader compatibility, exact frozen snapshot/history and static package',count)
