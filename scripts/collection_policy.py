"""Single repository policy. No provider or transport access."""
import json
from pathlib import Path

POLICY_PATH = Path(__file__).resolve().parents[1] / 'policy.json'
SOURCES = ('cbp','cbsa','dwt','ontario511','ontario511_alerts',
           'ontario511_road_conditions','ontario511_construction','cbsa_hours')

def integer(v, lo, hi):
    return type(v) is int and lo <= v <= hi

def validate(p):
    if not isinstance(p,dict) or p.get('schema') != 'nexus-collection-policy-v1':
        raise ValueError('policy schema')
    c,w,s,d = (p.get(k) for k in ('collection','watchdog','sources','phase_discovery'))
    if not all(isinstance(x,dict) for x in (c,w,s,d)):
        raise ValueError('policy sections')
    if not all(integer(c.get(k),5,60) for k in ('minimum_minutes','target_minutes','overdue_minutes','native_interval_minutes')):
        raise ValueError('collection timing')
    if not c['minimum_minutes'] <= c['target_minutes'] <= c['overdue_minutes']:
        raise ValueError('collection window')
    if type(w.get('enabled')) is not bool or not integer(w.get('check_minutes'),1,60) or 60 % w['check_minutes'] or w['check_minutes'] > c['minimum_minutes']:
        raise ValueError('watchdog configuration')
    n=c['native_interval_minutes']
    if 60 % n or n < c['minimum_minutes'] or not isinstance(c.get('native_cron'),str):
        raise ValueError('native schedule')
    parts=c['native_cron'].split()
    if len(parts)!=5 or parts[1:]!=['*']*4:
        raise ValueError('native cron format')
    try:
        minutes=[int(x) for x in parts[0].split(',')]
    except ValueError:
        raise ValueError('native cron minutes') from None
    if not minutes or minutes != sorted(set(minutes)) or any(not 0<=x<60 for x in minutes) or any(b-a!=n for a,b in zip(minutes,minutes[1:]+[minutes[0]+60])):
        raise ValueError('native cron interval')
    if set(s)!=set(SOURCES):
        raise ValueError('source set')
    for name,row in s.items():
        if not isinstance(row,dict) or not integer(row.get('cache_minutes'),1,1440) or not integer(row.get('max_attempts_per_collection'),1,2 if name=='cbsa' else 1):
            raise ValueError('source policy')
    if d.get('enabled') is not False or d.get('rolling_attempt_limits') is not None:
        raise ValueError('phase activation requires separate authority')
    return p

POLICY=validate(json.loads(POLICY_PATH.read_text(encoding='utf-8')))
COLLECTION=POLICY['collection']
CACHE_MINUTES={k:v['cache_minutes'] for k,v in POLICY['sources'].items()}
ATTEMPT_LIMITS={k:v['max_attempts_per_collection'] for k,v in POLICY['sources'].items()}
