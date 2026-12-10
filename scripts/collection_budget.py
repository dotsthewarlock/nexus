"""Conservative rolling source reservations, in the existing Actions artifact.

Reserve before requests, charge the entire reservation even on failure, and
never renew the clock of a deferred source. One prior archive read per plan.
The artifact service and serialized publisher are the trust boundary; this is
not a claim of a provider-approved quota or an independent distributed lock.
"""
import io
import json
import subprocess
import zipfile
from datetime import timedelta
try:
    from scripts.collection_policy import POLICY, ATTEMPT_LIMITS, CACHE_MINUTES, phase_slot, phase_window, utc_stamp
except ModuleNotFoundError:
    from collection_policy import POLICY, ATTEMPT_LIMITS, CACHE_MINUTES, phase_slot, phase_window, utc_stamp

REPO='dotsthewarlock/nexus'
HORIZON=86400+360
MAX_BYTES=512*1024

def clock(value):
    from datetime import datetime,timezone
    t=datetime.fromisoformat(value.replace('Z','+00:00'))
    if t.tzinfo is None: raise ValueError('reservation time')
    return t.astimezone(timezone.utc)

def phase_admission(policy,now,previous_at,event,kind,slot):
    d=policy['phase_discovery'];c=policy['collection']
    if not d['enabled']:
        return 'phase_inactive' if kind or slot else 'eligible'
    if d['stop_latched']: return 'phase_stop_latched'
    if now-utc_stamp(d['ledger_since'])<timedelta(seconds=HORIZON):
        return 'phase_ledger_not_ready'
    if kind not in ('','rotation','recovery') or (kind or slot) and event!='workflow_dispatch':
        return 'invalid_phase_request'
    if kind=='rotation':
        try: planned=int(slot)
        except (TypeError,ValueError): return 'invalid_phase_request'
        delay=now.timestamp()*1000-planned
        # A slot is valid for less than the minimum admission interval;
        # late requests can only enter as overdue recovery.
        if phase_window(policy,now) and phase_slot(planned,c) and 0<=delay<(c['target_minutes']-c['minimum_minutes'])*60000 and delay<c['minimum_minutes']*60000:
            return 'rotation'
    elif slot:
        return 'invalid_phase_request'
    if previous_at is not None and (now-previous_at).total_seconds()<c['overdue_minutes']*60:
        return 'native_fallback_not_due'
    return 'recovery'

def amounts(value):
    if not isinstance(value,dict) or set(value)!=set(ATTEMPT_LIMITS):
        raise ValueError('reservation source set')
    if any(type(n) is not int or not 0<=n<=(2 if k=='cbsa' else 1) for k,n in value.items()):
        raise ValueError('reservation amount')
    return dict(value)

def entry(row,plan):
    w=row['workflow_run']
    return {'artifact_id':row['id'],'run_id':w['id'],'revision':w['head_sha'],
            'created_at':clock(row['created_at']).isoformat(),'attempts':amounts(plan)}

def archive(artifact_id):
    raw=subprocess.run(['gh','api',f'/repos/{REPO}/actions/artifacts/{artifact_id}/zip'],
                       check=True,capture_output=True,timeout=10).stdout
    if len(raw)>MAX_BYTES: raise ValueError('journal zip bound')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        members=z.infolist()
        if len(members)!=1 or members[0].filename!='nexus-admission.json' or members[0].file_size>MAX_BYTES or members[0].flag_bits&1:
            raise ValueError('journal member')
        return json.loads(z.read(members[0]))

def journal(rows,now,strict=False,load=archive):
    """Reconcile the cumulative prior plan against exact artifact metadata.

    In ordinary mode an old/unreadable marker is charged at hard maximum;
    phase mode requires complete matched plans for the covered interval.
    """
    relevant=[r for r in rows if (now-clock(r['created_at'])).total_seconds()<HORIZON]
    if not relevant:
        if strict: raise ValueError('no rolling journal evidence')
        return [],now,None
    if any(r['expired'] or (now-clock(r['created_at'])).total_seconds()<-120 for r in relevant):
        raise ValueError('rolling reservation unavailable')
    latest=max(relevant,key=lambda r:(clock(r['created_at']),r['id']))
    try:
        m=load(latest['id']);w=latest['workflow_run']
        if m.get('schema')!='nexus-collection-admission-v1' or m.get('run_id')!=w['id'] or m.get('revision')!=w['head_sha']:
            raise ValueError('journal identity')
        coverage=clock(m['coverage_since'])
        if coverage>clock(latest['created_at']) or type(m.get('attempt')) is not int or m['attempt']<1: raise ValueError('journal coverage/attempt')
        if strict and (now-coverage).total_seconds()<HORIZON: raise ValueError('rolling journal not mature')
        past=m.get('history')
        if not isinstance(past,list) or len(past)>1000: raise ValueError('journal history')
        prior={}
        for x in past:
            if type(x.get('artifact_id')) is not int or x['artifact_id'] in prior or x['artifact_id']==latest['id']: raise ValueError('journal duplicate')
            prior[x['artifact_id']]=x
        current_ids={r['id'] for r in relevant}
        if any((now-clock(x['created_at'])).total_seconds()<HORIZON and x['artifact_id'] not in current_ids for x in past):
            raise ValueError('missing prior reservation metadata')
        out=[]
        for row in relevant:
            if row['id']==latest['id']:
                out.append(entry(row,m['attempts']))
            else:
                x=prior[row['id']]
                expected=entry(row,x['attempts'])
                if x!=expected: raise ValueError('journal mismatch')
                out.append(expected)
        return out,coverage,m
    except (ValueError,TypeError,KeyError,AttributeError,OSError,subprocess.SubprocessError,zipfile.BadZipFile):
        if strict: raise ValueError('rolling journal unverified') from None
        # Legacy reservations may have attempted every source. Never undercount.
        return [entry(r,{k:2 if k=='cbsa' else 1 for k in ATTEMPT_LIMITS}) for r in relevant],now,None

def due_sources(previous,now,configured):
    # Use the collector's own cache contracts, including valid empty alerts.
    try:
        from scripts import source_policy,observation_contract,ontario_511
    except ModuleNotFoundError:
        import source_policy,observation_contract,ontario_511
    fields={'cbp':('directions','us'),'cbsa':('directions','ca'),'dwt':('supplemental','dwt'),
            **{k:('supplemental',v[2]) for k,v in ontario_511.ENDPOINTS.items()}}
    scratch={'sources':{},'directions':{},'supplemental':{}}
    plan=dict(ATTEMPT_LIMITS)
    for k,(group,field) in fields.items():
        if k.startswith('ontario511') and not configured or source_policy.reuse_cached_source(scratch,previous,k,group,field,now):
            plan[k]=0
    if previous and observation_contract.reusable_hours(previous,now): plan['cbsa_hours']=0
    return plan

def reserve(plan,history,now,policy,lookup):
    """All reserved requests count, including cancelled/failed/unused stages.

    Per-source guard is based on last possible attempt completion, not success.
    A missing completion is bounded by the reservation's execution envelope.
    Each exhausted source is deferred independently.
    """
    plan=amounts(plan);d=policy['phase_discovery']
    if not d['enabled']: return plan
    latest={};totals={k:0 for k in plan}
    for e in history:
        t=clock(e['created_at']);a=amounts(e['attempts'])
        for k,n in a.items():
            if not n: continue
            if (now-t).total_seconds()<HORIZON: totals[k]+=n
            if k not in latest or t>clock(latest[k]['created_at']): latest[k]=e
    ends={}
    for k in plan:
        cap=d['rolling_attempt_limits'][k]
        plan[k]=min(plan[k],max(0,cap-totals[k]))
        if not plan[k] or k not in latest: continue
        e=latest[k];created=clock(e['created_at']);guard=policy['sources'][k]['cache_minutes']*60
        if (now-created).total_seconds()>=guard+360: continue
        rid=e['run_id']
        if rid not in ends:
            try: end=lookup(rid)
            except (ValueError,TypeError,KeyError,AttributeError,OSError,subprocess.SubprocessError): end=None
            ends[rid]=end if hasattr(end,'tzinfo') and created<=end<=now+timedelta(minutes=2) else created+timedelta(seconds=360)
        if (now-ends[rid]).total_seconds()<guard: plan[k]=0
    return plan

def prior_phase_health(marker, get, read_archive, lookup, policy, now):
    """Check exact previous outcome before another phase reservation.

    Missing evidence, rate-limit responses, or two failed publications stop
    the experiment. A stopped run does not issue a new marker, so it cannot
    erase the evidence that stopped it. Expired/missing history fails strict.
    """
    if not isinstance(marker,dict): raise ValueError('phase outcome missing')
    rid=marker['run_id'];attempt=marker['attempt'];revision=marker['revision']
    d=policy['phase_discovery'];c_policy=policy['collection']
    trial=d['trial_start']
    same_trial=marker.get('trial_start')==trial
    streak=marker.get('phase_failure_streak',0) if same_trial else 0
    credits=marker.get('phase_credits',0) if same_trial else 0
    last_credit=marker.get('phase_last_credit',0) if same_trial else 0
    if type(credits) is not int or not 0<=credits<=20160 or type(last_credit) is not int or last_credit<0:
        raise ValueError('phase coverage counters')
    if type(streak) is not int or not 0<=streak<2: raise ValueError('phase failure streak')
    name=f'nexus-diagnostics-{rid}-{attempt}'
    data=get(f'/repos/{REPO}/actions/runs/{rid}/artifacts?name={name}&per_page=100')
    rows=data.get('artifacts')
    if data.get('total_count')!=1 or not isinstance(rows,list) or len(rows)!=1:
        if lookup(rid) is False: return phase_result(streak+1,credits,last_credit,policy,now)
        raise ValueError('phase outcome unavailable')
    row=rows[0];w=row.get('workflow_run',{})
    if row.get('name')!=name or row.get('expired') is not False or w.get('id')!=rid or w.get('head_sha')!=revision or w.get('head_branch')!='main':
        raise ValueError('phase outcome identity')
    e=read_archive(row['id'],str(rid),attempt)
    if not isinstance(e,dict): raise ValueError('phase outcome archive')
    c=e.get('collection',{});p=e.get('publication') or {}
    if c.get('run_id')!=str(rid) or c.get('revision')!=revision or e.get('attempt')!=attempt:
        raise ValueError('phase outcome identity')
    for k,n in amounts(marker['attempts']).items():
        v=c.get('sources',{}).get(k,{})
        count=v.get('request_count');actual=v.get('attempts')
        if type(count) is not int or not 0<=count<=n or not isinstance(actual,list) or len(actual)!=count or any(not isinstance(x,dict) or x.get('outcome') not in ('ok','rate_limited','http_4xx','http_5xx','http_other','timeout','transport','invalid_payload','other') for x in actual):
            raise ValueError('phase attempt evidence')
        if any(x['outcome']=='rate_limited' for x in actual): return 'stop_rate_limit'
    verified=p.get('verified') is True and p.get('run_id')==str(rid) and p.get('revision')==revision and p.get('snapshot_at')==c.get('assembled_at')
    streak=0 if verified else streak+1
    if same_trial and marker.get('phase_request')=='rotation':
        slot=int(marker.get('phase_slot') or 0)
        start_ms=int(utc_stamp(trial).timestamp()*1000)
        if phase_slot(slot,c_policy) and slot>=start_ms and slot>last_credit and c.get('phase_slot_at') and clock(c['phase_slot_at']).timestamp()*1000==slot and c.get('phase_request')=='rotation':
            # Credit actual primary attempts within the assigned five-minute
            # phase window, not queued dispatch or cache-only publications.
            for name in ('cbp','cbsa','dwt'):
                v=c['sources'][name];r=v.get('retrieved_at')
                if v['request_count']>0 and r and 0<=clock(r).timestamp()*1000-slot<300000:
                    credits+=1;last_credit=slot;break
    return phase_result(streak,credits,last_credit,policy,now)

def phase_result(streak,credits,last_credit,policy,now):
    if streak>=2: return 'stop_publication'
    if phase_window(policy,now):
        step=policy['collection']['target_minutes']*60000
        start=int(utc_stamp(policy['phase_discovery']['trial_start']).timestamp()*1000)
        first=((start+step-1)//step)*step
        cutoff=int(now.timestamp()*1000)-300000
        expected=max(0,(cutoff-first)//step+1)
        qualified=credits-(1 if last_credit>cutoff else 0)
        if qualified<0 or qualified>expected: raise ValueError('phase coverage chronology')
        if expected>=12 and (expected-qualified)*5>expected: return 'stop_cadence'
    return {'streak':streak,'credits':credits,'last_credit':last_credit}

def outcome_archive(artifact_id,rid,attempt):
    try:
        from scripts import capture_history
    except ModuleNotFoundError:
        import capture_history
    return capture_history.archive(capture_history.api(f'/repos/{REPO}/actions/artifacts/{artifact_id}/zip',65536),rid,attempt)
