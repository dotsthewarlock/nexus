#!/usr/bin/env python3
"""Validate the compatible public v2 envelope, without requiring source availability."""
from datetime import datetime, timedelta, timezone
import json
import re
import sys
try:
    from scripts.observation_contract import parse_time, IDS
except ModuleNotFoundError:
    from observation_contract import parse_time, IDS

CATEGORIES={'ca':('standard','commercial','nexus'), 'us':('standard','nexus','ready','commercial','fast','pedestrian')}
STATES={'reported','closed','unavailable','not_applicable','missing','invalid','unpublished'}
SOURCE_STATES={'ok','error','not_collected','not_configured'}

def require(condition, message):
    if not condition: raise ValueError(message)

def timestamp(value, label, required=False):
    require((value is None and not required) or parse_time(value) is not None, 'Invalid '+label+' timestamp')

def validate(data, now=None):
    now=now or datetime.now(timezone.utc)
    require(isinstance(data,dict) and data.get('schema')=='nexus-live-v2','Unexpected snapshot schema')
    generated=parse_time(data.get('generated_at'))
    require(generated is not None and generated<=now+timedelta(minutes=2),'Invalid snapshot generated_at')
    for name in ('sources','directions','supplemental'):
        require(isinstance(data.get(name),dict),'Missing '+name+' object')
    for key,src in data['sources'].items():
        require(isinstance(src,dict) and src.get('status') in SOURCE_STATES,'Invalid source status: '+key)
        timestamp(src.get('retrieved_at'),key+' retrieval',src['status'] in ('ok','error'))
        timestamp(src.get('last_success_at'),key+' last success',src.get('retained_previous') is True)
        require(not(src.get('retained_previous') and src['status']!='error'),'Retained source must remain error: '+key)
        if 'coverage' in src: require(type(src['coverage']) is int and src['coverage']>=0,'Invalid coverage: '+key)
    for key,direction in [('cbp','us'),('cbsa','ca')]:
        src=data['sources'].get(key)
        require(isinstance(src,dict) and src.get('status') in ('ok','error'),'Missing primary source status: '+key)
        records=data['directions'].get(direction)
        require(isinstance(records,dict),'Invalid direction records: '+direction)
        require(src['status']!='ok' or bool(records),'Unusable successful primary response: '+key)
        if 'coverage' in src: require(src['coverage']==len(records),'Primary coverage mismatch: '+key)
        for ident,port in records.items():
            require(ident in IDS and isinstance(port,dict),'Invalid crossing: '+str(ident))
            for category in CATEGORIES[direction]:
                raw=port.get(category)
                if raw is None: continue
                require(isinstance(raw,dict) and raw.get('status') in STATES,'Invalid '+direction+'/'+ident+'/'+category+' state')
                minutes=raw.get('minutes')
                require((raw['status']=='reported' and type(minutes) is int and 0<=minutes<=720) or (raw['status']!='reported' and minutes is None),'Invalid inspection wait value')
                # A missing measurement clock is compatible, but never current in the read model.
                timestamp(raw.get('observation_at'),'inspection observation')
                count=raw.get('lanes_open')
                require(count is None or type(count) is int and count>=0,'Invalid lane count')
    extra=data['supplemental']
    dwt=extra.get('dwt',{})
    require(isinstance(dwt,dict),'Invalid DWT object')
    for direction,record in dwt.items():
        require(direction in ('ca','us') and isinstance(record,dict),'Invalid DWT direction')
        timestamp(record.get('observation_at'),'DWT observation')
        counts=record.get('lane_counts',{})
        require(isinstance(counts,dict) and all(k in ('car','nexus','truck') and (v is None or type(v) is int and v>=0) for k,v in counts.items()),'Invalid DWT counts')
        require(record.get('travel_time_category') is None or isinstance(record['travel_time_category'],str),'Invalid DWT travel condition')
    schedules=extra.get('cbsa_nexus_hours',{})
    require(isinstance(schedules,dict),'Invalid schedule object')
    for ident,schedule in schedules.items():
        require(ident in IDS and isinstance(schedule,dict) and isinstance(schedule.get('groups'),list),'Invalid schedule record')
        for group in schedule['groups']:
            require(isinstance(group,dict) and isinstance(group.get('rows'),list) and all(isinstance(row,dict) for row in group['rows']),'Invalid schedule rows')
    for key in ('ontario511_events','ontario511_construction','ontario511_road_conditions','ontario511_alerts'):
        records=extra.get(key,[])
        require(isinstance(records,list) and all(isinstance(row,dict) for row in records),'Invalid advisory records: '+key)
        require(len(records)<=60,'Advisory record limit exceeded: '+key)
        for row in records:
            if 'relevance' in row:
                require(row['relevance']=='regional','Invalid advisory relevance')
            for field in ('source_id','organization','link_id'):
                if field in row:
                    value=row[field]
                    require(isinstance(value,str) and len(value)<=80 and (not value or re.fullmatch(r'[A-Za-z0-9 ._:-]+',value)),'Invalid advisory provenance')
            if 'schedule' in row:
                schedule=row['schedule']
                require(isinstance(schedule,dict) and schedule.get('kind') in ('none','unresolved','daily_local'),'Invalid advisory schedule')
                if schedule['kind']=='daily_local':
                    require(set(schedule)=={'kind','start_minute','end_minute'} and all(type(schedule.get(k)) is int and 0<=schedule[k]<1440 for k in ('start_minute','end_minute')) and schedule['start_minute']!=schedule['end_minute'],'Invalid daily advisory schedule')
                else:
                    require(set(schedule)=={'kind'},'Unexpected advisory schedule fields')
    # Inspect all values, not only source metadata; avoid echoing any credential.
    serialized=json.dumps(data,allow_nan=False)
    require(not re.search(r'(?:[?&]|\\u0026)(?:key|api_key|apikey|access_token|token|signature)=',serialized,re.I),'Credential-bearing URL detected')
    return data

def check(path):
    with open(path,encoding='utf-8') as stream: return validate(json.load(stream))

if __name__=='__main__':
    path=sys.argv[1] if len(sys.argv)>1 else 'data/live.json'
    check(path)
    print(f'Validated Nexus snapshot: {path}')
