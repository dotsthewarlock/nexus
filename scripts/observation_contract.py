"""Typed Nexus live-v2 observation contract and pure adapter helpers.
No I/O except caller-supplied snapshots. Source and measurement states stay distinct.
"""
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional, Union
import json
import re
from hashlib import sha256
from zoneinfo import ZoneInfo
try:
    from scripts.collection_policy import CACHE_MINUTES
except ModuleNotFoundError:
    from collection_policy import CACHE_MINUTES

UTC=timezone.utc
IDS=('ambassador','tunnel','gordie')
SOURCE_RECENT_MINUTES=20
OBSERVATION_RECENT_MINUTES=20
HISTORY_EXPIRE_MINUTES=120
CLOCK_SKEW_MINUTES=2

def parse_time(value):
    if not isinstance(value,str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})',value.strip(),re.I): return None
    value=value.strip()
    try:
        t=datetime.fromisoformat(value.replace('Z','+00:00'))
        return t.astimezone(UTC) if t.tzinfo is not None else None
    except (ValueError,OverflowError): return None

def age(value, now):
    t=parse_time(value)
    if t is None: return float('inf')
    n=(now-t).total_seconds()/60
    return float('inf') if n < -CLOCK_SKEW_MINUTES else max(0,n)

def source_evidence(source, snapshot, now):
    source=source if isinstance(source,dict) else {}
    retrieved=age(source.get('retrieved_at'),now); assembled=age(snapshot.get('generated_at'),now)
    last=age(source.get('last_success_at'),now)
    verified=source.get('status')=='ok' and not source.get('retained_previous')
    retained=source.get('status')=='error' and source.get('retained_previous') is True and last<=HISTORY_EXPIRE_MINUTES
    return dict(verified=verified,retained=retained,fresh=verified and retrieved<=SOURCE_RECENT_MINUTES and assembled<=SOURCE_RECENT_MINUTES,
                historical=(verified and retrieved<=HISTORY_EXPIRE_MINUTES or retained) and assembled<=HISTORY_EXPIRE_MINUTES)


@dataclass(frozen=True)
class Observation:
    type: str
    source: str
    crossing: str
    direction: str
    category: str
    unit: Optional[str]
    value: Union[int,str,dict,None]
    status: str
    observation_at: Optional[str]
    retrieved_at: Optional[str]
    snapshot_at: Optional[str]
    last_success_at: Optional[str]
    source_status: str
    retained: bool
    first_seen_at: Optional[str]=None
    interpretation: Optional[str]=None
    vehicle: Optional[str]=None
    cached: bool=False


def adapt_snapshot(data, supplemental=False):
    """Read compatible v2 fields without changing wire schema or synthesizing time."""
    if not isinstance(data,dict) or data.get('schema')!='nexus-live-v2' or not parse_time(data.get('generated_at')):
        raise ValueError('invalid v2 envelope')
    if not all(isinstance(data.get(k),dict) for k in ('sources','directions','supplemental')):
        raise ValueError('invalid snapshot objects')
    tracked=data.get('collection',{}).get('observation_tracker',{}).get('records',{})
    def make(typ,src,ident,dir,cat,unit,value,status,stamp,interpretation=None):
        meta=data['sources'].get(src,{})
        rec=tracked.get(f'{src}.{ident}.{cat}',{}) if typ=='inspection_wait' else data.get('collection',{}).get('dwt_observation_tracker',{}).get(f'dwt.{dir}.{cat}',{})
        return Observation(typ,src,ident,dir,cat,unit,value,status,stamp,meta.get('retrieved_at'),data['generated_at'],meta.get('last_success_at'),meta.get('status','missing'),meta.get('retained_previous') is True,rec.get('first_seen_at'),interpretation,('commercial' if cat in ('commercial','fast','truck') else 'pedestrian' if cat=='pedestrian' else 'passenger') if typ in ('inspection_wait','lane_count','schedule') else None,meta.get('cache_reused') is True)
    for dir,src,categories in [('ca','cbsa',('standard','commercial')),('us','cbp',('standard','nexus','ready','commercial','fast','pedestrian'))]:
        records=data['directions'].get(dir,{})
        if not isinstance(records,dict): raise ValueError('invalid direction')
        for ident in IDS:
            port=records.get(ident,{})
            if not isinstance(port,dict): raise ValueError('invalid crossing')
            for cat in categories:
                raw=port.get(cat)
                if raw is None: raw={}
                if not isinstance(raw,dict): raise ValueError('invalid reading')
                status=raw.get('status','missing'); value=raw.get('minutes'); stamp=raw.get('observation_at')
                if status=='reported' and (type(value) is not int or not 0<=value<=720 or parse_time(stamp) is None): status='invalid'; value=None
                if status!='reported': value=None
                yield make('inspection_wait',src,ident,dir,cat,'min',value,status,stamp)
    dwt=data['supplemental'].get('dwt',{})
    for dir in ('ca','us'):
        raw=dwt.get(dir,{})
        for cat in ('car','nexus','truck'):
            count=raw.get('lane_counts',{}).get(cat)
            valid=type(count) is int and 0<=count<=20 and parse_time(raw.get('observation_at')) is not None
            yield make('lane_count','dwt','tunnel',dir,cat,'lanes',count if valid else None,'reported' if valid else 'missing' if count is None else 'invalid',raw.get('observation_at'),'Operator-reported open lanes, not independently verified physical operation')
        travel=raw.get('travel_time_category')
        yield make('travel_condition','dwt','tunnel',dir,'operator_category',None,travel if isinstance(travel,str) and parse_time(raw.get('observation_at')) else None,'reported' if isinstance(travel,str) and parse_time(raw.get('observation_at')) else 'missing',raw.get('observation_at'),'Operator travel category; not an inspection wait')
    if supplemental:
        # Separate measurement types; schedules/advisories have their own time semantics.
        for ident,record in data['supplemental'].get('cbsa_nexus_hours',{}).items():
            yield make('schedule','cbsa_hours',ident,'ca','nexus',None,record,'reported',None,'Published schedule only; not live lane operation')
        for src,field in [('ontario511','ontario511_events'),('ontario511_construction','ontario511_construction'),('ontario511_road_conditions','ontario511_road_conditions'),('ontario511_alerts','ontario511_alerts')]:
            for record in data['supplemental'].get(field,[]):
                yield make('advisory',src,'regional','ca',field,None,record,'reported',record.get('last_updated') or record.get('observation_at'),'Regional context only; not crossing delay')


def operator_time(raw):
    """Operator supplies naive local wall time; reject ambiguous/nonexistent DST times."""
    try: wall=datetime.strptime(raw,'%m/%d/%Y %I:%M:%S %p')
    except (TypeError,ValueError): return None
    zone=ZoneInfo('America/Toronto')
    candidates={wall.replace(tzinfo=zone,fold=f).astimezone(UTC) for f in (0,1)}
    candidates={t for t in candidates if t.astimezone(zone).replace(tzinfo=None)==wall}
    return next(iter(candidates)).isoformat().replace('+00:00','Z') if len(candidates)==1 else None

def select_newest(rows):
    """Return newest uniquely determined dated record; conflicting equal clocks -> unknown."""
    dated=[(parse_time(r.get('observation_at')),r) for r in rows]
    dated=[(t,r) for t,r in dated if t is not None]
    if not dated: return rows[0] if rows and all(r==rows[0] for r in rows) else None
    latest=max(t for t,_ in dated)
    tied=[r for t,r in dated if t==latest]
    return tied[0] if all(r==tied[0] for r in tied) else None

def normalize_dwt(payload):
    """Pure candidate adapter, with explicit timestamp confidence and duplicate handling."""
    if not isinstance(payload,list): raise ValueError('DWT payload not array')
    groups={'ca':[],'us':[]}
    for item in payload:
        if not isinstance(item,dict): continue
        direction={'detroit to windsor':'ca','windsor to detroit':'us'}.get(' '.join(str(item.get('Direction','')).lower().split()))
        if direction is None: continue
        counts={}
        for category,field in [('car','CarLaneCount'),('nexus','NexusLaneCount'),('truck','TruckLaneCount')]:
            try:
                raw=item.get(field); n=int(raw) if type(raw) in (int,str) else -1
                counts[category]=n if 0<=n<=20 else None
            except (ValueError,TypeError): counts[category]=None
        groups[direction].append({'source':'DWT','observation_at':operator_time(item.get('DetailsDate')),'lane_counts':counts,'travel_time_category':str(item.get('DetailsTravelTime','')).strip()[:50] or None})
    out={d:r for d,rows in groups.items() if (r:=select_newest(rows)) is not None}
    if not out: raise ValueError('no unambiguous DWT reports')
    return out

def track_dwt(data, prior=None):
    """New tracker records are created only after a successful uncached retrieval."""
    prior=prior if isinstance(prior,dict) else {}; src=data['sources'].get('dwt',{})
    if src.get('status')!='ok' or src.get('cache_reused') or src.get('retained_previous'): return dict(prior)
    out={}
    for obs in adapt_snapshot(data):
        if obs.source!='dwt' or obs.status!='reported': continue
        key=f'dwt.{obs.direction}.{obs.category}'
        raw=json.dumps([obs.type,obs.value,obs.observation_at],separators=(',',':'))
        fp=sha256(raw.encode()).hexdigest()
        prev=prior.get(key,{})
        out[key]={'fingerprint':fp,'observation_at':obs.observation_at,'first_seen_at':prev.get('first_seen_at') if prev.get('fingerprint')==fp else src.get('retrieved_at')}
    return out


def reusable_hours(data, now):
    """Return only successful, non-retained, <24h schedule cache; preserve original clocks.
    An error fallback stays an error and cannot become a successful cache reuse.
    """
    src=data.get('sources',{}).get('cbsa_hours',{})
    records=data.get('supplemental',{}).get('cbsa_nexus_hours')
    if src.get('status')!='ok' or src.get('retained_previous') or not isinstance(records,dict) or not records:
        return None
    if age(src.get('last_success_at') or src.get('retrieved_at'),now)>=CACHE_MINUTES['cbsa_hours']: return None
    return {'source':{**src,'cache_reused':True},'records':records}


def camera_capabilities(payload):
    """Evaluation only: normalize documented Ontario 511 metadata, not imagery.
    API has no documented observation timestamp; do not synthesize one or infer live playback.
    Reject non-HTTPS URLs and query-bearing view URLs (possible credentials).
    """
    from urllib.parse import urlsplit
    if not isinstance(payload,list): raise ValueError('camera payload must be an array')
    out=[]
    for cam in payload:
        if not isinstance(cam,dict): continue
        lat,lon=cam.get('Latitude'),cam.get('Longitude')
        if type(lat) not in (int,float) or type(lon) not in (int,float) or not(42.14<=lat<=42.39 and -83.27<=lon<=-82.87): continue
        if type(cam.get('Id')) is not int: continue
        views=[]
        for view in cam.get('Views',[]) if isinstance(cam.get('Views'),list) else []:
            if not isinstance(view,dict) or view.get('Status')!='Enabled' or not isinstance(view.get('Url'),str): continue
            try: url=urlsplit(view['Url'])
            except ValueError: continue
            if url.scheme!='https' or not url.hostname or url.username or url.password or url.query or url.fragment: continue
            views.append({'id':view.get('Id'),'url':view['Url'],'description':str(view.get('Description',''))[:200]})
        if views: out.append({'type':'media_capability','source':'Ontario 511','id':cam['Id'],'latitude':lat,'longitude':lon,'direction':str(cam.get('Direction','Unknown')),'location':str(cam.get('Location',''))[:200],'views':views,'observation_at':None,'live_verified':False})
    return out
