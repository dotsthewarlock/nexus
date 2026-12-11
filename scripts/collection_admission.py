"""Shared, serialized publisher admission; no provider calls.

An immutable reservation is verified before provider access. The collector step
has a five-minute timeout; completion is the conservative last possible request
clock. Re-evaluate ambiguous reservations within the bounded execution envelope.
"""
import argparse
import json
import os
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
try:
    from scripts.collection_policy import COLLECTION, POLICY
    from scripts import collection_budget
except ModuleNotFoundError:
    from collection_policy import COLLECTION, POLICY
    import collection_budget

NAME='nexus-collection-admission-v1'
REPO='dotsthewarlock/nexus'
WORKFLOW=422950649
MAX_PAGES=10
START_WINDOW=60
STEP_TIMEOUT=300
UTC=timezone.utc

def stamp(v):
    if not isinstance(v,str):
        raise ValueError('clock')
    t=datetime.fromisoformat(v.replace('Z','+00:00'))
    if t.tzinfo is None:
        raise ValueError('clock')
    return t.astimezone(UTC)

def positive(x):
    return type(x) is int and x>0

def api(path, timeout=10):
    raw=subprocess.run(['gh','api',path],check=True,capture_output=True,timeout=timeout).stdout
    if len(raw)>2_000_000:
        raise ValueError('API response bound')
    return json.loads(raw)

def reservation_list(get=api):
    rows=[]; total=None; ids=set()
    for page in range(1,MAX_PAGES+1):
        data=get(f'/repos/{REPO}/actions/artifacts?name={NAME}&per_page=100&page={page}')
        n,a=data.get('total_count'),data.get('artifacts')
        if type(n) is not int or not 0<=n<=MAX_PAGES*100 or not isinstance(a,list):
            raise ValueError('reservation history bound')
        if total is None: total=n
        if n!=total or len(a)!=min(100,total-len(rows)):
            raise ValueError('reservation history changed')
        for r in a:
            w=r.get('workflow_run')
            if r.get('name')!=NAME or not positive(r.get('id')) or r['id'] in ids or not isinstance(w,dict) or not positive(w.get('id')) or w.get('head_branch')!='main' or type(r.get('expired')) is not bool:
                raise ValueError('reservation identity')
            stamp(r.get('created_at'));ids.add(r['id']);rows.append(r)
        if len(rows)==total: return rows
    raise ValueError('incomplete reservation history')

def last_collection(run_id,get=api,require_first_attempt=False):
    """Completed collection clock, False for proved no collection, None for unknown."""
    run=get(f'/repos/{REPO}/actions/runs/{run_id}')
    if run.get('id')!=run_id or run.get('workflow_id')!=WORKFLOW or run.get('head_branch')!='main' or not positive(run.get('run_attempt')):
        raise ValueError('publisher identity')
    # A reservation's metadata has a run ID, not an attempt ID. If a
    # rerun exists, never mistake its skipped step for the original attempt.
    if require_first_attempt and run['run_attempt']!=1:
        return None
    if run.get('status')=='completed' and run.get('conclusion')=='skipped':
        return None if require_first_attempt else False
    data=get(f'/repos/{REPO}/actions/runs/{run_id}/attempts/{run["run_attempt"]}/jobs?per_page=100')
    jobs=data.get('jobs')
    if not isinstance(jobs,list) or data.get('total_count')!=len(jobs) or len(jobs)>1:
        return None
    if not jobs:
        return False if run.get('status')=='completed' and not require_first_attempt else None
    job=jobs[0]
    if job.get('run_id')!=run_id or job.get('run_attempt')!=run['run_attempt'] or job.get('head_sha')!=run.get('head_sha') or job.get('name')!='publish' or not isinstance(job.get('steps'),list):
        return None
    steps=[s for s in job['steps'] if s.get('name')=='Collect official data']
    if len(steps)!=1: return None
    s=steps[0]
    if s.get('status')=='completed' and s.get('conclusion')=='skipped': return False
    if s.get('status')!='completed' or not s.get('completed_at'): return None
    return stamp(s['completed_at'])

def decision(rows, now, run_id, lookup, previous_at=None, minimum=None):
    minimum=minimum if minimum is not None else COLLECTION['minimum_minutes']*60
    if any(r['workflow_run']['id']==run_id and not r['expired'] for r in rows):
        return 'reservation_already_exists'
    if previous_at is not None:
        age=(now-previous_at).total_seconds()
        if age < -120: return 'history_unknown'
        if age < minimum: return 'minimum_interval'
    for row in rows:
        created=stamp(row['created_at'])
        age=(now-created).total_seconds()
        if age < -120 or row['expired'] and age < minimum+START_WINDOW+STEP_TIMEOUT:
            return 'history_unknown'
        if age >= minimum+START_WINDOW+STEP_TIMEOUT:
            continue
        end=lookup(row['workflow_run']['id'])
        if end is False: continue
        if end is None:
            return 'reservation_pending'
        if end < created or (now-end).total_seconds() < -120:
            return 'history_unknown'
        if (now-end).total_seconds() < minimum:
            return 'minimum_interval'
    return 'admitted'

def legacy_bridge(now,run_id,get=api):
    """First/empty ledger only: inspect actual publisher steps, not creation."""
    data=get(f'/repos/{REPO}/actions/workflows/publish.yml/runs?branch=main&per_page=8')
    rows=data.get('workflow_runs');n=data.get('total_count')
    if not isinstance(rows,list) or type(n) is not int or len(rows)!=min(n,8) or not rows:
        raise ValueError('publisher history')
    for row in rows:
        rid=row.get('id')
        if not positive(rid): raise ValueError('publisher history')
        if rid==run_id or row.get('status')=='completed' and row.get('conclusion')=='skipped': continue
        if row.get('status')=='completed' and row.get('updated_at') and (now-stamp(row['updated_at'])).total_seconds()>=COLLECTION['minimum_minutes']*60: continue
        end=last_collection(rid,get)
        if end is None and row.get('status')=='queued' and row.get('created_at')==row.get('updated_at'):
            jobs=get(f'/repos/{REPO}/actions/runs/{rid}/attempts/{row["run_attempt"]}/jobs?per_page=1')
            if jobs.get('total_count')==0 and jobs.get('jobs')==[]: continue
        if end is None: return 'history_unknown'
        if end is not False and (now-end).total_seconds()<COLLECTION['minimum_minutes']*60:
            return 'minimum_interval'
    return 'admitted'

def prior_snapshot(path):
    try:
        from scripts.fetch_live import validated_previous
    except ModuleNotFoundError:
        from fetch_live import validated_previous
    try:
        p=validated_previous(json.loads(Path(path).read_text(encoding='utf-8')))
        return p
    except (OSError,ValueError,TypeError,KeyError):
        return None

def plan(previous,marker,output,run_id,now,get=api,load=collection_budget.archive):
    rows=reservation_list(get)
    prior=prior_snapshot(previous)
    at=stamp(prior['generated_at']) if prior else None
    reason=collection_budget.phase_admission(POLICY,now,at,os.environ.get('GITHUB_EVENT_NAME',''),
        os.environ.get('NEXUS_PHASE_REQUEST',''),os.environ.get('NEXUS_PHASE_SLOT',''))
    effective_kind=reason if reason in ('rotation','recovery') else ''
    if effective_kind: reason='eligible'
    if POLICY['phase_discovery']['enabled'] and os.environ.get('GITHUB_RUN_ATTEMPT')!='1':
        reason='phase_rerun_blocked'
    if reason=='eligible':
        reason=decision(rows,now,run_id,lambda rid:last_collection(rid,get,require_first_attempt=True),at)
    if reason=='admitted' and not any(not r['expired'] for r in rows):
        reason=legacy_bridge(now,run_id,get)
    if reason=='admitted':
        phase=POLICY['phase_discovery']['enabled']
        history,coverage,last=collection_budget.journal(rows,now,strict=phase,load=load)
        streak=credits=last_credit=0
        if phase:
            health=collection_budget.prior_phase_health(last,get,collection_budget.outcome_archive,lambda rid:last_collection(rid,get,require_first_attempt=True),POLICY,now)
            if isinstance(health,str): reason=health
            else: streak,credits,last_credit=health['streak'],health['credits'],health['last_credit']
        prospective=collection_budget.due_sources(prior,now,os.environ.get('NEXUS_ONTARIO_CONFIGURED')=='true')
        attempts=collection_budget.reserve(prospective,history,now,POLICY,lambda rid:last_collection(rid,get,require_first_attempt=True))
        # A cache-only publication is not a phase collection.
        if reason=='admitted' and not any(attempts.values()):
            reason='no_eligible_sources'
        if reason=='admitted':
            Path(marker).write_text(json.dumps({'schema':NAME,'run_id':run_id,'attempt':int(os.environ['GITHUB_RUN_ATTEMPT']),'revision':os.environ['GITHUB_SHA'],'created_at':now.isoformat(),
                'attempts':attempts,'history':history,'coverage_since':coverage.isoformat(),'phase_failure_streak':streak,
                'phase_request':effective_kind,'phase_slot':os.environ.get('NEXUS_PHASE_SLOT','') if effective_kind=='rotation' else '',
                'trial_start':POLICY['phase_discovery']['trial_start'],'phase_credits':credits,'phase_last_credit':last_credit})+'\n',encoding='utf-8')
    with open(output,'a',encoding='utf-8') as out:
        out.write('admitted='+('true' if reason=='admitted' else 'false')+'\n')
    print('Nexus admission: '+reason)
    return 1 if reason=='history_unknown' else 0

def verify(row,artifact_id,run_id,revision,now):
    w=row.get('workflow_run',{})
    if row.get('id')!=artifact_id or row.get('name')!=NAME or row.get('expired') is not False or w.get('id')!=run_id or w.get('head_branch')!='main' or w.get('head_sha')!=revision:
        return False
    age=(now-stamp(row.get('created_at'))).total_seconds()
    return 0<=age<=START_WINDOW

def verify_reservation(artifact_id,run_id,revision,get=api,clock=lambda:datetime.now(UTC),
                       monotonic=None,sleep=None):
    """Retry only bounded verification reads; never reuse partial history."""
    monotonic = monotonic or time.monotonic
    sleep = sleep or time.sleep
    deadline = monotonic() + START_WINDOW

    def report(attempt, reason):
        # Fixed codes only; API output and exception text may be sensitive.
        print(f'Nexus admission verification: attempt={attempt} reason={reason}')

    if (not positive(artifact_id) or not positive(run_id) or
            not isinstance(revision,str) or len(revision)!=40 or
            any(c not in '0123456789abcdef' for c in revision)):
        report(0,'reservation_identity_invalid')
        return False

    def bounded_get(path):
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise TimeoutError('verification deadline')
        return api(path, timeout=min(10,remaining)) if get is api else get(path)

    for attempt in range(1,5):
        if monotonic() >= deadline:
            report(attempt,'verification_deadline')
            return False
        try:
            rows = reservation_list(bounded_get)
        except (OSError,subprocess.SubprocessError):
            report(attempt,'api_unavailable')
        except (ValueError,KeyError,TypeError,AttributeError):
            report(attempt,'history_inconsistent')
        else:
            if monotonic() >= deadline:
                report(attempt,'verification_deadline')
                return False
            matches = [r for r in rows if r['id']==artifact_id]
            if matches:
                row = matches[0]  # reservation_list rejects duplicate IDs.
                now = clock()
                if verify(row,artifact_id,run_id,revision,now):
                    return True
                if row['expired'] or not 0 <= (now-stamp(row['created_at'])).total_seconds() <= START_WINDOW:
                    report(attempt,'reservation_expired')
                else:
                    report(attempt,'reservation_identity_invalid')
                return False
            report(attempt,'reservation_not_visible')
        if attempt < 4:
            if deadline-monotonic() <= 2:
                report(attempt,'verification_deadline')
                return False
            sleep(2)
    report(4,'verification_exhausted')
    return False

def main():
    p=argparse.ArgumentParser()
    p.add_argument('action',choices=['plan','verify'])
    p.add_argument('--previous',default='/tmp/nexus-previous.json')
    p.add_argument('--marker',default='/tmp/nexus-admission.json')
    args=p.parse_args()
    try:
        if os.environ['GITHUB_REPOSITORY']!=REPO or os.environ['GITHUB_REF']!='refs/heads/main':
            raise ValueError('publisher scope')
        rid=int(os.environ['GITHUB_RUN_ID'])
        if args.action=='plan':
            return plan(args.previous,args.marker,os.environ['GITHUB_OUTPUT'],rid,datetime.now(UTC))
        aid=int(os.environ['NEXUS_RESERVATION_ID'])
        if verify_reservation(aid,rid,os.environ['GITHUB_SHA']):
            print('Nexus admission: exact reservation visible');return 0
    except (ValueError,KeyError,OSError,TypeError,AttributeError,subprocess.SubprocessError):
        pass
    print('Nexus admission: history or reservation unverified; no provider access')
    return 1

if __name__=='__main__':
    raise SystemExit(main())
