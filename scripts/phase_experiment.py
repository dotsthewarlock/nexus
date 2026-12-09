"""Nexus phase-diversity preparation. Offline/shadow only; no dispatch or provider access."""
from datetime import datetime, timedelta, timezone
from collections import Counter
import argparse, hashlib, json, math, re
from pathlib import Path

PRIMARY=('cbp','cbsa','dwt')
ALL=('cbp','cbsa','dwt','ontario511','ontario511_alerts','ontario511_road_conditions','ontario511_construction','cbsa_hours')
GUARDS=dict(zip(ALL,(9,9,9,10,10,30,60,1440)))
MODELS=('M0','M1_20','M1_30','M1_60','M2','M3','M4','M5')
SCHEMA='nexus-phase-experiment-v1'
MAX_ENTRIES=6144
MAX_BYTES=64*1024*1024
# 71 gaps: 61*10+10*11=720. Each seventh gap advances minute residue.
GAPS=tuple(11 if (i+1)%7==0 else 10 for i in range(71))
def offsets():
    t=3; result=[]
    for g in GAPS:
        result.append(t%720);t+=g
    return tuple(sorted(result))
OFFSETS=offsets()
def cron_lines():
    groups={}
    for h in range(12):
        minutes=tuple(t%60 for t in OFFSETS if t//60==h)
        groups.setdefault(minutes,[]).extend((h,h+12))
    return [','.join(map(str,mins))+' '+','.join(map(str,sorted(hours)))+' * * *' for mins,hours in sorted(groups.items())]
def parse_time(s):
    if not isinstance(s,str):return None
    try:
        t=datetime.fromisoformat(s.replace('Z','+00:00'))
        return t.astimezone(timezone.utc) if t.tzinfo else None
    except (TypeError,ValueError,OverflowError):return None
def stamp(t):return t.isoformat().replace('+00:00','Z')
def minutes(a,b):return (b-a).total_seconds()/60
def key(row):return (row['collection']['run_id'],row['attempt'])
def canonical(obj):return json.dumps(obj,sort_keys=True,separators=(',',':'),allow_nan=False)
def digest(obj):return hashlib.sha256(canonical(obj).encode()).hexdigest()
def num(x):return type(x) in (int,float) and math.isfinite(x) and x>=0
def obj(x):return x if isinstance(x,dict) else {}
def integer(x):return type(x) is int and x>=0
def bounded_attempts(x):
    a=x.get('attempts');n=x.get('request_count')
    if not integer(n) or n>3 or not isinstance(a,list) or len(a)!=n:return None
    if any(not isinstance(v,dict) or v.get('outcome') not in ('ok','rate_limited','http_4xx','http_5xx','http_other','timeout','transport','invalid_payload','other') for v in a):return None
    return n
def check_records(rows):
    if not isinstance(rows,list) or len(rows)>MAX_ENTRIES:raise ValueError('record cap')
    seen=set();prior=None
    for e in rows:
        c=obj(e.get('collection'));at=parse_time(c.get('assembled_at'));run=c.get('run_id');revision=c.get('revision')
        if c.get('schema')!='nexus-capture-diagnostics-v1' or not isinstance(run,str) or not re.fullmatch(r'\d{1,20}',run) or not isinstance(revision,str) or not re.fullmatch(r'[a-f0-9]{40}',revision) or not integer(e.get('attempt')) or not e['attempt'] or not at:raise ValueError('invalid identity')
        k=key(e)
        if k in seen or prior and at<=prior:raise ValueError('duplicate or ambiguous chronology')
        seen.add(k);prior=at
        if not isinstance(c.get('sources'),dict):raise ValueError('missing sources')
    return rows
def publication(e):
    c=e['collection'];p=obj(e.get('publication'));at=parse_time(c['assembled_at']);checked=parse_time(p.get('checked_at'))
    if p.get('schema')!='nexus-publication-diagnostics-v1' or p.get('run_id')!=c['run_id'] or p.get('revision')!=c['revision'] or parse_time(p.get('snapshot_at'))!=at or p.get('verified') is not True or not checked or checked<at:return None
    return checked
def age_consistent(x):
    a=obj(x.get('observation_age_minutes'));n=a.get('n');lo=a.get('min');hi=a.get('max');recent=x.get('timestamped_recent')
    if not integer(n) or n==0 or not num(lo) or not num(hi) or lo>hi or not integer(recent) or recent>n:return False
    if recent and lo>20.005:return False
    if not recent and hi<19.995:return False
    for c in obj(x.get('inspection_coverage')).values():
        if not isinstance(c,dict) or not integer(c.get('current')) or c['current']>3 or c['current']>recent or c.get('comparable') is not (c['current']>=2):return False
    return True
def useful(e,x,source):
    """Conservative remaining-life proxy, not counterfactual availability."""
    p=publication(e);c=e['collection'];at=parse_time(c['assembled_at']);r=parse_time(x.get('retrieved_at'))
    if not p or not r or r>at or not age_consistent(x):return None
    life=max(0,min(20-minutes(at,p),20-minutes(r,p),20-x['observation_age_minutes']['max']-minutes(at,p)-.005))
    if source=='dwt':return life
    cats=('standard','nexus') if source=='cbp' else ('standard',)
    cov=obj(x.get('inspection_coverage'))
    if any(k not in cov for k in cats):return None
    return sum(life if cov[k]['comparable'] else 0 for k in cats)/len(cats)
def opportunities(rows,source):
    """Maintain the previous retrieval boundary, not the previous successful row.
    Invalid/failure/gap resets anchors; cached duplicates are not new observations."""
    result=[];rejected=Counter();prior=None;last_advance=None
    for e in rows:
        c=e['collection'];x=obj(c['sources'].get(source));at=parse_time(c['assembled_at']);r=parse_time(x.get('retrieved_at'));n=bounded_attempts(x)
        if prior:
            pc,px,pr=prior
            linked=c['revision']==pc['revision'] and parse_time(c.get('previous_snapshot_at'))==parse_time(pc['assembled_at'])
        else:linked=False;pr=None
        if not linked:last_advance=None
        if linked and x.get('state')=='cached' and n==0 and r==pr and r and px.get('state') in ('fetched','cached'):
            prior=(c,x,r);rejected['cached']+=1;continue
        # successful HTML fallback is eligible; failed CSV contributes to n, not to advancement labels
        eligible=x.get('state')=='fetched' and n is not None and n>0 and any(a['outcome']=='ok' for a in x['attempts']) and r and r<=at and age_consistent(x)
        comp=obj(x.get('comparison'))
        comparable=linked and pr and px.get('state') in ('fetched','cached') and 0<minutes(pr,r)<=40 if eligible else False
        comparable=bool(comparable and parse_time(comp.get('previous_successful_check_at'))==pr and integer(comp.get('matched')) and comp['matched']>0 and all(comp.get(k)==0 for k in ('regressed','missing','new')) and integer(comp.get('advanced')) and comp['advanced']<=comp['matched'] and x.get('change') in ('advanced','unchanged','value_only') and (x['change']=='advanced')==(comp['advanced']>0))
        if not comparable:
            rejected['unqualified_or_discontinuous']+=1;last_advance=None;prior=(c,x,r) if eligible else None;continue
        elapsed=minutes(last_advance,r) if last_advance else None
        advanced=int(comp['advanced']>0)
        result.append(dict(run=c['run_id'],attempt=e['attempt'],revision=c['revision'],assembled=stamp(at),at=stamp(r),phase=r.minute//10,elapsed=elapsed,advanced=advanced,requests=n,utility=useful(e,x,source),lower=stamp(pr),upper=stamp(r),trigger=c.get('trigger','unknown')))
        if advanced:last_advance=r
        prior=(c,x,r)
    return result,dict(rejected)
def elapsed_bin(n):
    return None if n is None else 0 if n<20 else 1 if n<40 else 2 if n<60 else 3 if n<90 else 4
def counts(rows,kind):
    result={}
    for r in rows:
        e=elapsed_bin(r['elapsed']);k=str(r['phase']) if kind=='phase' else str(e) if kind=='elapsed' and e is not None else str(r['phase'])+':'+str(e) if kind=='hybrid' and e is not None else None
        if k is None:continue
        # phase/elapsed tables have distinct keys; no fall-through for missing anchors
        if kind=='elapsed' and e is None:continue
        a=result.setdefault(k,[0,0]);a[0]+=1;a[1]+=r['advanced']
    return result
def probability(v,min_n=10):
    return (v[1]+1)/(v[0]+2) if v and v[0]>=min_n else None
def fit(train,cutoff,revision):
    model={'revision':revision,'frozen_through':stamp(cutoff),'training_n':len(train),'training_sha256':digest(train),'baseline':(sum(r['advanced'] for r in train)+1)/(len(train)+2),'phase':counts(train,'phase'),'elapsed':counts(train,'elapsed'),'hybrid':counts(train,'hybrid')}
    return model
def predict(m,r,kind):
    e=elapsed_bin(r['elapsed'])
    if kind=='M2':return probability(m['phase'].get(str(r['phase'])),20)
    if kind=='M3':return probability(m['elapsed'].get(str(e)),10) if e is not None else None
    if kind=='M4':return (probability(m['hybrid'].get(str(r['phase'])+':'+str(e)),10) if e is not None else None) or predict(m,r,'M3') or predict(m,r,'M2')
    if kind=='M5':return predict(m,r,'M3')
    return None
def evaluate(m,hold,source):
    result={}
    for kind in MODELS:
        selected=[];skipped=[];predictions=[];last=None;last_seen=None
        for r in hold:
            t=parse_time(r['at']);p=predict(m,r,kind)
            if p is not None:predictions.append((p,r['advanced']))
            # gaps or revision boundaries reset hypothetical selection; never claim skipping failures
            if last_seen is None or minutes(last_seen,t)>40 or parse_time(r['lower'])!=last_seen:last=None
            age=minutes(last,t) if last else None
            if kind=='M0':take=True
            elif kind.startswith('M1_'):take=last is None or age>=int(kind.split('_')[1])
            else:
                limit=20 if kind=='M5' else 60
                take=last is None or age>=limit or p is None or p>=m['baseline']
            if take:selected.append(r);last=t
            else:skipped.append(r)
            last_seen=t
        known=[r for r in selected if r['utility'] is not None];miss=[r for r in skipped if r['utility'] is not None]
        result[kind]={'opportunities':len(selected),'requests':sum(r['requests'] for r in selected),'skipped_requests':sum(r['requests'] for r in skipped),'advances':sum(r['advanced'] for r in selected),'skipped_advances':sum(r['advanced'] for r in skipped),'known_utility':len(known),'unknown_utility':len(selected)-len(known),'observed_utility':round(sum(r['utility'] for r in known),4),'skipped_observed_utility':round(sum(r['utility'] for r in miss),4),'unknown_skipped_utility':len(skipped)-len(miss),'probability_scored':len(predictions),'brier':round(sum((p-y)**2 for p,y in predictions)/len(predictions),5) if predictions else None,'constant_brier_on_same_rows':round(sum((m['baseline']-y)**2 for _,y in predictions)/len(predictions),5) if predictions else None,'counterfactual_availability':None,'counterfactual_detection_delay':None}
    return result
def review(rows,start,revision,days=7):
    if days not in (7,14):raise ValueError('duration')
    if not start or start.tzinfo is None or start.utcoffset()!=timedelta(0):raise ValueError('UTC start required')
    check_records(rows);end=start+timedelta(days=days);cut=start+timedelta(days=5)
    if any(e['collection']['revision']!=revision for e in rows):raise ValueError('mixed revisions: split explicitly')
    # Only an explicitly bounded experiment cohort may be evaluated. Earlier qualified
    # data may seed training but cannot satisfy the experimental coverage requirement.
    bounded=[e for e in rows if parse_time(e['collection']['assembled_at'])<end]
    out={}
    for s in PRIMARY:
        ops,rejected=opportunities(bounded,s)
        train=[r for r in ops if parse_time(r['assembled'])<cut]
        hold=[r for r in ops if cut<=parse_time(r['at']) and parse_time(r['assembled'])<end]
        exp_train=[r for r in train if parse_time(r['at'])>=start]
        a=Counter(r['phase'] for r in exp_train);b=Counter(r['phase'] for r in hold)
        model=fit(train,cut,revision)
        coverage=all(a[i]>=20 and b[i]>=5 for i in range(6))
        out[s]={'model':model,'experimental_train':len(exp_train),'holdout':len(hold),'training_phase_counts':[a[i] for i in range(6)],'holdout_phase_counts':[b[i] for i in range(6)],'coverage_pass':coverage,'rejected':rejected,'models':evaluate(model,hold,s)}
    return {'schema':SCHEMA,'revision':revision,'start':stamp(start),'freeze':stamp(cut),'end':stamp(end),'sources':out,'decision':'HOLD','E4_E5':'unproven: one-step shadow conditional on actual preceding observations; no autonomous replay, counterfactual availability or delay','E8':'authorization required'}
def budget_gate(history,now,planned,limits,*,recovery_verified=False,activation_authorized=False,stop_latched=False):
    """Read-only preflight for a prospective complete publisher run.
    Input must be an externally verified complete rolling 24h attempt ledger;
    no dispatch authority. Include all attempts including failed stages.
    Unknown history or caps fail closed. A cap is supplied by release authority,
    never inferred from historical averages. The ledger is not a durable lock."""
    if stop_latched:return 'stop_latched'
    if not recovery_verified:return 'recovery_unverified'
    if not activation_authorized:return 'activation_hold'
    if not isinstance(history,dict) or history.get('complete') is not True or parse_time(history.get('through'))!=now:return 'unknown_history'
    if not isinstance(planned,dict) or not isinstance(limits,dict) or set(planned)!=set(ALL) or set(limits)!=set(ALL):return 'unknown_budget'
    a=history.get('attempts')
    if not isinstance(a,list) or len(a)>10000:return 'unknown_history'
    total=Counter();last={}
    for x in a:
        if not isinstance(x,dict):return 'unknown_history'
        s=x.get('source');t=parse_time(x.get('at'));n=x.get('count')
        if s not in ALL or not t or t>now or not integer(n) or not 1<=n<=3:return 'unknown_history'
        if x.get('rate_limited') is True:return 'rate_limit_stop'
        if now-t<timedelta(days=1):total[s]+=n
        last[s]=max(t,last.get(s,t))
    for s in ALL:
        n=planned[s];cap=limits[s]
        if not integer(n) or n>3 or not integer(cap):return 'unknown_budget'
        if total[s]+n>cap:return 'budget_stop'
        if n and s in last and minutes(last[s],now)<GUARDS[s]:return 'guard_stop'
    return 'eligible_for_separate_activation'
def stop_gate(metrics):
    """Conservative experiment suspension decision; caller must durably latch stop.
    No stop event may itself dispatch or invoke rollback. Unknown metrics stop."""
    if not isinstance(metrics,dict):return 'unknown_metrics'
    for k in ('provenance_ok','budget_ok','recovery_ok','guard_ok','collector_ok'):
        if metrics.get(k) is not True:return 'stop_'+k
    if metrics.get('rate_limit') is not False:return 'stop_rate_limit'
    for k in ('missed_or_late','planned_opportunities','consecutive_failed_publications'):
        if not integer(metrics.get(k)):return 'unknown_metrics'
    if metrics['consecutive_failed_publications']>=2:return 'stop_publication'
    if metrics['planned_opportunities']>=12 and metrics['missed_or_late']/metrics['planned_opportunities']>.2:return 'stop_cadence'
    return 'continue_shadow'
def watchdog_compatibility():
    # Existing candidate watchdog only recovers at :18/:38/:58, suppresses fresh
    # snapshots and has a >=20m recent-run cooldown. Cannot run rotation itself.
    return {'watchdog_slots':[18,38,58],'rotation_collision_slots':[t for t in OFFSETS if t%60 in (18,38,58)],'recovery_only':True,'activation_blocker':'verify active watchdog identity and recovery; enforce combined live budget atomically before activation'}
def main():
    p=argparse.ArgumentParser();p.add_argument('--schedule',action='store_true');p.add_argument('--history',type=Path);p.add_argument('--start');p.add_argument('--revision');p.add_argument('--days',type=int,default=7);p.add_argument('--output',type=Path);a=p.parse_args()
    if a.schedule:
        print(canonical({'schema':SCHEMA,'cron':cron_lines(),'slots':OFFSETS,'checks_per_day':2*len(OFFSETS),'compatibility':watchdog_compatibility(),'decision':'HOLD'}));return
    if not a.history or not a.output or not a.start or not a.revision:raise SystemExit('explicit history, UTC start, exact revision and output required')
    if a.history.stat().st_size>MAX_BYTES:raise ValueError('history byte cap')
    data=json.loads(a.history.read_text())
    if data.get('schema')!='nexus-capture-history-v1':raise ValueError('history envelope')
    report=review(data['entries'],parse_time(a.start),a.revision,a.days)
    with a.output.open('x') as f:f.write(canonical(report)+'\n')
if __name__=='__main__':main()
