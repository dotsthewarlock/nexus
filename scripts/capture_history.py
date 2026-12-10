"""Bounded public diagnostic history. No provider calls; never affects live data."""
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen

SCHEMA = 'nexus-capture-history-v1'
URL = 'https://dotsthewarlock.github.io/nexus/data/capture-history.json'
REPO = 'dotsthewarlock/nexus'
MAX = 8 * 1024 * 1024
SIDE = 16384
CAP = 1536
SOURCES = ('cbp','cbsa','dwt','ontario511','ontario511_alerts','ontario511_road_conditions','ontario511_construction','cbsa_hours')
STATES = ('fetched','cached','retained','failed','not_collected','not_configured','missing')
OUTCOMES = ('ok','rate_limited','http_4xx','http_5xx','http_other','timeout','transport','invalid_payload','other')
CBSA_REASONS = ('insufficient_structure','no_matching_crossing','invalid_timestamp','duplicate_conflict','mixed_rejections','other')
CATEGORIES = ('standard','nexus','ready','commercial','fast')
CHANGES = ('advanced','unchanged','regressed','coverage_changed','value_only','unknown')
ART = re.compile(r'nexus-diagnostics-([0-9]{1,20})-([1-9][0-9]{0,5})')
def obj(v): return v if isinstance(v,dict) else {}
def enum(v, choices): return v if isinstance(v,str) and v in choices else None
def ident(v, pattern): return v if isinstance(v,str) and re.fullmatch(pattern,v) else None
def num(v, limit=1000000, integer=False):
    return v if type(v) in ((int,) if integer else (int,float)) and 0<=v<=limit else None
def count(v, limit=10000): return num(v,limit,True)
def stamp(v):
    if not isinstance(v,str) or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)',v): return None
    try: return datetime.fromisoformat(v.replace('Z','+00:00')).astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')
    except (ValueError,OverflowError): return None
def dt(v): return datetime.fromisoformat(v.replace('Z','+00:00'))
def boolean(v): return v if type(v) is bool else None
def encode(v): return (json.dumps(v,separators=(',',':'),allow_nan=False)+'\n').encode()
def parse(raw,limit):
    if len(raw)>limit: raise ValueError('size')
    return json.loads(raw)
def age(v):
    v=obj(v); n=count(v.get('n')); lo=num(v.get('min')); hi=num(v.get('max'))
    if n is None or n==0 or lo is None or hi is None or hi<lo: return {'n':n if n==0 else None,'min':None,'max':None}
    return {'n':n,'min':lo,'max':hi}
def source(v):
    v=obj(v)
    out={'state':enum(v.get('state'),STATES),'retrieved_at':stamp(v.get('retrieved_at')),'last_success_at':stamp(v.get('last_success_at')),
         'coverage':count(v.get('coverage')),'min_check_minutes':count(v.get('min_check_minutes'),1440),'change':enum(v.get('change'),CHANGES) or 'unknown'}
    attempts=v.get('attempts')
    a=[{'outcome':enum(obj(x).get('outcome'),OUTCOMES),'duration_ms':count(obj(x).get('duration_ms'),600000)} for x in attempts] if isinstance(attempts,list) and len(attempts)<=3 else []
    n=count(v.get('request_count'),3)
    out['request_count']=n if len(a)==n and all(x['outcome'] for x in a) else None
    out['attempts']=a if out['request_count'] is not None else []
    for k in ('timestamped_recent','timestamped_historical','timestamped_unavailable'):
        if k in v: out[k]=count(v[k])
    if 'observation_age_minutes' in v: out['observation_age_minutes']=age(v['observation_age_minutes'])
    if 'comparison' in v:
        q=obj(v['comparison']); out['comparison']={k:count(q.get(k)) for k in ('matched','advanced','regressed','values_changed','missing','new')}
        out['comparison'].update(previous_successful_check_at=stamp(q.get('previous_successful_check_at')),gap_minutes=num(q.get('gap_minutes'),40),advancement_minutes=age(q.get('advancement_minutes')))
    cov=obj(v.get('inspection_coverage'))
    if cov:
        out['inspection_coverage']={}
        for k in CATEGORIES:
            if k not in cov: continue
            q=obj(cov[k]); vals={x:count(q.get(x),3) for x in ('current','old','unavailable','closure_reported','not_published','agency_na')}
            if all(x is not None for x in vals.values()) and sum(vals.values())==3 and boolean(q.get('comparable'))==(vals['current']>=2):
                out['inspection_coverage'][k]={**vals,'comparable':q['comparable']}
    return out
def collection(v):
    v=obj(v)
    if v.get('schema')!='nexus-capture-diagnostics-v1': return None
    r={'schema':v['schema'],'run_id':ident(v.get('run_id'),r'[0-9]{1,20}'),'revision':ident(v.get('revision'),r'[a-f0-9]{40}'),
       'trigger':enum(v.get('trigger'),('schedule','workflow_dispatch','push','pull_request','local','other')) or 'other',
       'assembled_at':stamp(v.get('assembled_at')),'started_at':stamp(v.get('started_at')),'previous_snapshot_at':stamp(v.get('previous_snapshot_at')),
       'duration_ms':count(v.get('duration_ms'),600000),'configured_interval_minutes':count(v.get('configured_interval_minutes'),1440)}
    if not r['run_id'] or not r['assembled_at'] or not r['revision'] or not isinstance(v.get('sources'),dict): return None
    if r['previous_snapshot_at'] and r['previous_snapshot_at']>=r['assembled_at'] or r['started_at'] and r['started_at']>r['assembled_at']: return None
    if v.get('phase_request') in ('rotation','recovery','fallback'):
        r['phase_request']=v['phase_request']
        if v['phase_request']=='rotation' and stamp(v.get('phase_slot_at')):
            r['phase_slot_at']=stamp(v['phase_slot_at'])
    r['publication_gap_minutes']=num(v.get('publication_gap_minutes'))
    r['sources']={k:source(v['sources'][k]) for k in SOURCES if isinstance(v['sources'].get(k),dict)}
    cbsa=obj(v['sources'].get('cbsa')); path=cbsa.get('retrieval_path')
    if 'cbsa' in r['sources'] and isinstance(path,list) and len(path)<=2:
        r['sources']['cbsa']['retrieval_path']=[{'endpoint':enum(obj(x).get('endpoint'),('csv','html')),'transport':enum(obj(x).get('transport'),OUTCOMES),'normalization':enum(obj(x).get('normalization'),('not_attempted','ok','invalid_payload','other')),'duration_ms':count(obj(x).get('duration_ms'),600000),'fallback_reason':enum(obj(x).get('fallback_reason'),('transport_failure','normalization_failure'))} for x in path]
        for raw, clean in zip(path,r['sources']['cbsa']['retrieval_path']):
            reason=enum(obj(raw).get('normalization_reason'),CBSA_REASONS)
            if reason and clean['endpoint'] in ('csv','html') and clean['transport']=='ok' and clean['normalization'] in ('invalid_payload','other'):
                clean['normalization_reason']=reason
    return r if len(encode(r))<=SIDE else None
def publication(v,c):
    v=obj(v)
    if v.get('schema')!='nexus-publication-diagnostics-v1' or v.get('run_id')!=c['run_id'] or v.get('revision')!=c['revision'] or stamp(v.get('snapshot_at'))!=c['assembled_at']: return None
    checked=stamp(v.get('checked_at')); verified=boolean(v.get('verified'))
    if not checked or checked<c['assembled_at'] or verified is None: return None
    return {'schema':v['schema'],'run_id':c['run_id'],'revision':c['revision'],'snapshot_at':c['assembled_at'],'checked_at':checked,'verified':verified,
            'attempts':count(v.get('attempts'),10000),'verification_ms':count(v.get('verification_ms'),600000),'assembly_to_verified_minutes':num(v.get('assembly_to_verified_minutes')) if verified else None}
def entry(c,p,attempt):
    c=collection(c); attempt=count(attempt,999999)
    if not c or not attempt: return None
    return {'attempt':attempt,'collection':c,'publication':publication(p,c)}
def key(e): return (e['collection']['run_id'],e['attempt'])
def enrich_collection(a,b):
    # Only additive reason evidence, on otherwise identical sanitized records.
    # Do not mutate input records; disagreements quarantine the entire attempt.
    import copy
    a,b=copy.deepcopy(a),copy.deepcopy(b)
    ap=obj(a.get('sources',{}).get('cbsa')).get('retrieval_path',[])
    bp=obj(b.get('sources',{}).get('cbsa')).get('retrieval_path',[])
    if len(ap)!=len(bp): return None
    for x,y in zip(ap,bp):
        ar=x.get('normalization_reason'); br=y.get('normalization_reason')
        if ar and br and ar!=br: return None
        if ar or br: x['normalization_reason']=y['normalization_reason']=ar or br
    return a if a==b else None

def missing_reason(e):
    return any(x.get('transport')=='ok' and x.get('normalization') in ('invalid_payload','other') and not x.get('normalization_reason')
               for x in obj(e['collection']['sources'].get('cbsa')).get('retrieval_path',[]))

def merge(rows,now):
    earliest=now-timedelta(days=7); m={}; conflicts=set()
    for raw in rows:
        raw=obj(raw); e=entry(raw.get('collection'),raw.get('publication'),raw.get('attempt'))
        if not e or not earliest<=dt(e['collection']['assembled_at'])<=now: continue
        k=key(e); old=m.get(k)
        if k in conflicts: continue
        if old:
            combined=enrich_collection(old['collection'],e['collection'])
            if combined is None or old['publication'] and e['publication'] and old['publication']!=e['publication']:
                m.pop(k); conflicts.add(k)
            else: m[k]={'attempt':e['attempt'],'collection':combined,'publication':old['publication'] or e['publication']}
        else: m[k]=e
    return sorted(m.values(),key=lambda x:(x['collection']['assembled_at'],key(x))),len(conflicts)
def pack(rows,now,status,page):
    rows,conflicts=merge(rows,now); total=len(rows); rows=rows[-CAP:]
    feed={'schema':SCHEMA,'updated_at':stamp(now.isoformat()),'retention_days':7,'recovery':status,'scan_page':page,'conflicts':conflicts,'truncated':total-len(rows),'entries':rows}
    # Linear-time byte trimming with ample metadata margin.
    sizes=[len(encode(e)) for e in rows]; used=sum(sizes)+4096; drop=0
    while used>MAX and drop<len(rows): used-=sizes[drop]; drop+=1
    feed['entries']=rows[drop:]; feed['truncated']+=drop
    raw=encode(feed)
    if len(raw)>MAX: raise ValueError('history cap')
    return raw
def public_read(url,limit):
    with urlopen(Request(url,headers={'Cache-Control':'no-cache'}),timeout=5) as r:
        raw=r.read(limit+1)
    if len(raw)>limit: raise ValueError('size')
    return raw
def api(path,limit):
    # Fixed GitHub endpoint, existing read-only Actions token; never echo output/errors.
    raw=subprocess.run(['gh','api',path],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=5,check=True).stdout
    if len(raw)>limit: raise ValueError('size')
    return raw
def archive(raw,rid,attempt):
    if len(raw)>65536: raise ValueError('zip cap')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        info=z.infolist()
        if len(info)>2 or any(x.filename not in ('nexus-collection-diagnostics.json','nexus-publication-diagnostics.json') or x.file_size>SIDE or x.flag_bits&1 for x in info) or len({x.filename for x in info})!=len(info): raise ValueError('zip fields')
        names=z.namelist()
        def get(n): return parse(z.read(n),SIDE) if n in names else None
        c=get('nexus-collection-diagnostics.json')
        if obj(c).get('run_id')!=rid: return None
        return entry(c,get('nexus-publication-diagnostics.json'),attempt)
def build(now,run,attempt,local):
    rows=[]; page=2; status='ok'
    try:
        old=parse(public_read(URL+'?run='+run,MAX),MAX)
        if obj(old).get('schema')!=SCHEMA or not isinstance(old.get('entries'),list) or len(old['entries'])>CAP: raise ValueError('history schema')
        rows=old['entries']; page=count(old.get('scan_page'),30) or 2
        page=max(2,page)
    except Exception: status='previous_unavailable'
    prior,_=merge(rows,now); known={key(e):e for e in prior}
    # Two bounded metadata reads; newest page first, rotating older page second.
    deadline=time.monotonic()+18; downloads=0; seen=set()
    for idx in (1,page):
        if time.monotonic()>deadline: break
        try:
            data=parse(api('/repos/'+REPO+'/actions/artifacts?per_page=100&page='+str(idx),1000000),1000000)
            artifacts=data.get('artifacts',[])
            if not isinstance(artifacts,list): raise ValueError('list')
            if idx>1: page=2 if len(artifacts)<100 or idx>=30 else idx+1
            for a in artifacts:
                if downloads>=4 or time.monotonic()>deadline: break
                m=ART.fullmatch(str(a.get('name','')))
                if not m or a.get('expired') is not False or not count(a.get('size_in_bytes'),65536) or not count(a.get('id'),10**15): continue
                k=(m[1],int(m[2]))
                created=stamp(a.get('created_at'))
                if not created or dt(created)<now-timedelta(days=7) or k in seen or k in known and known[k]['publication'] and (idx==1 or not missing_reason(known[k])): continue
                seen.add(k); downloads+=1
                try:
                    e=archive(api('/repos/'+REPO+'/actions/artifacts/'+str(a['id'])+'/zip',65536),*k)
                    if e: rows.append(e)
                except Exception: status='partial'
        except Exception: status='partial'
    if downloads>=4: status='bounded_recovery'
    try:
        c=parse(Path(local).read_bytes(),SIDE)
        if obj(c).get('run_id')==run: rows.append(entry(c,None,attempt))
    except Exception: status='partial'
    return pack(rows,now,status,page)
def main():
    if sys.argv[1]=='verify':
        expected=Path(sys.argv[2]).read_bytes()
        actual=public_read(URL+'?verify='+os.environ['GITHUB_RUN_ID'],MAX)
        if actual!=expected: raise ValueError('feed differs')
        print('PUBLIC HISTORY MATCH sha256='+hashlib.sha256(actual).hexdigest())
        return
    now=datetime.now(timezone.utc)
    raw=build(now,os.environ['GITHUB_RUN_ID'],int(os.environ['GITHUB_RUN_ATTEMPT']),sys.argv[1])
    out=Path(sys.argv[2]); tmp=out.with_suffix('.tmp'); tmp.write_bytes(raw); tmp.replace(out)
    print('Capture history staged: '+str(len(raw))+' bytes')
if __name__=='__main__':
    try: main()
    except Exception:
        print('WARNING: Optional capture history unavailable.')
        sys.exit(1)
