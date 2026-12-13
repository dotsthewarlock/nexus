"""Bounded, allowlisted operational diagnostics; no raw exception text or payloads."""
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path

PATH=Path('/tmp/nexus-operations.jsonl')
MAX_BYTES=32768
TOKENS=re.compile(r'[a-z][a-z0-9_]{0,79}')
IDS=re.compile(r'[0-9]{1,20}')
SHA=re.compile(r'[a-f0-9]{40}')
STAGES={'admission','metadata','reservation','journal','publication'}
NUMBERS={'page','reported_total','expected_rows','received_rows','duplicate_count','scan','page_size','elapsed_ms','attempts','reservation_count','discrepancy_count'}
TIMES={'expected_snapshot_at','observed_snapshot_at','coverage_since'}
FLAGS={'provider_eligible','verified'}

def utc(value):
    try:
        d=datetime.fromisoformat(value.replace('Z','+00:00'))
        return d.astimezone(timezone.utc).isoformat(timespec='seconds') if d.tzinfo else None
    except (ValueError,TypeError,AttributeError,OverflowError):
        return None

def emit(stage,reason,**fields):
    if stage not in STAGES or not isinstance(reason,str) or not TOKENS.fullmatch(reason):
        return
    event={'schema':'nexus-operations-v1','stage':stage,'reason':reason,
           'at':datetime.now(timezone.utc).isoformat(timespec='seconds')}
    for key,env,pattern in [('run_id','GITHUB_RUN_ID',IDS),('attempt','GITHUB_RUN_ATTEMPT',IDS),('revision','GITHUB_SHA',SHA),('artifact_id','NEXUS_RESERVATION_ID',IDS)]:
        value=os.getenv(env,'')
        if pattern.fullmatch(value): event[key]=value
    trigger=os.getenv('GITHUB_EVENT_NAME','')
    if trigger in ('push','schedule','workflow_dispatch'): event['trigger']=trigger
    for key,value in fields.items():
        if key in NUMBERS and type(value) is int and 0<=value<=1000000: event[key]=value
        elif key in TIMES and (v:=utc(value)): event[key]=v
        elif key in FLAGS and type(value) is bool: event[key]=value
    raw=json.dumps(event,separators=(',',':'))+'\n'
    print('Nexus operations: '+raw.rstrip())
    try:
        if (PATH.stat().st_size if PATH.exists() else 0)+len(raw.encode())<=MAX_BYTES:
            with PATH.open('a',encoding='utf-8') as f: f.write(raw)
    except OSError:
        print('WARNING: Nexus operations artifact unavailable.')
