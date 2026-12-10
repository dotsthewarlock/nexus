"""Allowlisted collection telemetry. No network, scheduling or user data.

The sidecar is an optional operational artifact, never a source of live waits.
"""
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
import json
import math
import os
import re
import time
try:
    from scripts import observation_contract as contract, source_policy, source_coverage
except ModuleNotFoundError:
    import observation_contract as contract
    import source_policy
    import source_coverage

SOURCES = tuple(source_policy.MIN_CHECK_INTERVAL_MINUTES)
PRIMARY = ('cbp', 'cbsa', 'dwt')
CBSA_NORMALIZATION_REASONS = ('insufficient_structure', 'no_matching_crossing', 'invalid_timestamp',
                              'duplicate_conflict', 'mixed_rejections', 'other')
MAX_BYTES = 16384
UTC = timezone.utc


def stamp(x):
    t = contract.parse_time(x)
    return t.isoformat(timespec='seconds').replace('+00:00', 'Z') if t else None


def ident(x, pattern):
    return x if isinstance(x, str) and re.fullmatch(pattern, x) else None


def bounded(x, limit):
    return x if type(x) is int and 0 <= x <= limit else None


def minutes(a, b):
    a, b = contract.parse_time(a), contract.parse_time(b)
    return round((b-a).total_seconds()/60, 2) if a and b and b >= a else None


def classify_error(exc):
    if isinstance(exc, HTTPError):
        code=exc.code if type(exc.code) is int else 0
        return 'rate_limited' if code == 429 else 'http_4xx' if 400 <= code < 500 else 'http_5xx' if 500 <= code < 600 else 'http_other'
    if isinstance(exc, TimeoutError):
        return 'timeout'
    if isinstance(exc, URLError):
        return 'transport'
    if isinstance(exc, (ValueError, TypeError, KeyError)):
        return 'invalid_payload'
    return 'other'


class Capture:
    """Measure existing get_text calls; the original result/error is untouched."""
    def __init__(self):
        self.started = datetime.now(UTC).isoformat(timespec='seconds')
        self.clock = time.monotonic()
        self.attempts = {k: [] for k in SOURCES}
        self.previous = None
        self.cbsa_path = []

    def note_cbsa(self, endpoint, transport, normalization, duration_ms, normalization_reason=None):
        # Fixed vocabularies only. A stage record never contains URLs or messages.
        try:
            if endpoint not in ('csv', 'html') or len(self.cbsa_path) >= 2: return
            if transport not in ('ok','rate_limited','http_4xx','http_5xx','http_other','timeout','transport','invalid_payload','other'): return
            if normalization not in ('not_attempted','ok','invalid_payload','other'): return
            duration = bounded(duration_ms, 600000)
            reason = 'transport_failure' if transport != 'ok' else 'normalization_failure' if normalization not in ('ok','not_attempted') else None
            step = {'endpoint':endpoint,'transport':transport,'normalization':normalization,'duration_ms':duration,'fallback_reason':reason if not self.cbsa_path else None}
            if transport == 'ok' and normalization in ('invalid_payload', 'other') and normalization_reason is not None:
                step['normalization_reason'] = (normalization_reason if type(normalization_reason) is str and normalization_reason in CBSA_NORMALIZATION_REASONS else 'other')
            self.cbsa_path.append(step)
        except Exception:
            pass

    def fetch(self, name, fn, url):
        before = time.monotonic()
        outcome = 'ok'
        try:
            return fn(url)
        except Exception as exc:
            try: outcome = classify_error(exc)
            except Exception: outcome = 'other'
            raise
        finally:
            # Recording must never override the source result or error.
            try:
                if name in SOURCES and len(self.attempts[name]) < 3:
                    self.attempts[name].append({'duration_ms': min(600000, max(0, round((time.monotonic()-before)*1000))), 'outcome': outcome})
            except Exception:
                pass


def source_state(data, name):
    src = (data or {}).get('sources', {}).get(name, {})
    if src.get('retained_previous') is True: return 'retained'
    if src.get('status') == 'ok': return 'cached' if src.get('cache_reused') is True else 'fetched'
    if src.get('status') == 'error': return 'failed'
    return src.get('status') if src.get('status') in ('not_collected','not_configured') else 'missing'


def observations(data):
    """Only stable schema coordinates; no raw notices or payload strings."""
    out = {k: {} for k in PRIMARY}
    if not data: return out
    for o in contract.adapt_snapshot(data):
        key = f'{o.crossing}.{o.direction}.{o.category}'
        t = stamp(o.observation_at)
        # Record valid timestamped measurements only; unknown closure times are not clocks.
        if o.status == 'reported' and t and minutes(t, o.snapshot_at) is not None:
            out[o.source][key] = (t, o.value, stamp(o.first_seen_at))
    return out


def compare(current, previous):
    shared = set(current) & set(previous)
    advances = sum(current[k][0] > previous[k][0] for k in shared)
    regressions = sum(current[k][0] < previous[k][0] for k in shared)
    changes = sum(current[k][1] != previous[k][1] for k in shared)
    return dict(matched=len(shared), advanced=advances, regressed=regressions, values_changed=changes,
                missing=len(set(previous)-set(current)), new=len(set(current)-set(previous)))


def record(data, previous=None, capture=None, model=None):
    from datetime import datetime
    now = contract.parse_time(data.get('generated_at'))
    if not now: raise ValueError('missing assembly clock')
    c = data.get('collection', {})
    run = ident(c.get('run_id'), r'[0-9]{1,20}')
    rev = ident(os.getenv('GITHUB_SHA'), r'[0-9a-f]{40}')
    trigger = c.get('trigger') if c.get('trigger') in ('schedule','workflow_dispatch','push','pull_request','local') else 'other'
    out = {'schema':'nexus-capture-diagnostics-v1','run_id':run,'revision':rev,'trigger':trigger,
           'started_at':stamp(capture.started) if capture else None,'assembled_at':stamp(data['generated_at']),
           'duration_ms':min(600000, max(0, round((time.monotonic()-capture.clock)*1000))) if capture else None,
           'configured_interval_minutes':bounded(c.get('configured_interval_minutes'),1440),
           'previous_snapshot_at':stamp(c.get('previous_snapshot_at')),
           'publication_gap_minutes':minutes(c.get('previous_snapshot_at'),data['generated_at']), 'sources':{}}
    if c.get('phase_request') in ('rotation','recovery','fallback'):
        out['phase_request']=c['phase_request']
        if c.get('phase_request')=='rotation' and stamp(c.get('phase_slot_at')):
            out['phase_slot_at']=stamp(c['phase_slot_at'])
    curr, prev = observations(data), observations(previous)
    for name in SOURCES:
        src = data.get('sources', {}).get(name, {})
        state = source_state(data,name)
        attempts = capture.attempts[name] if capture else []
        row = {'state':state,'retrieved_at':stamp(src.get('retrieved_at')),'last_success_at':stamp(src.get('last_success_at')),
               'coverage':bounded(src.get('coverage'),10000),'min_check_minutes':source_policy.MIN_CHECK_INTERVAL_MINUTES[name],
               'attempts':attempts,'request_count':len(attempts) if capture else None,
               'decision':'policy_deferred' if src.get('policy_deferred') is True else 'cache_guard' if state=='cached' else 'existing_fetch_path' if state in ('fetched','failed','retained') else 'not_collected'}
        if name == 'cbsa' and capture and capture.cbsa_path:
            row['retrieval_path'] = [dict(step) for step in capture.cbsa_path]
        if state in ('failed','retained'):
            row['failure_code']=attempts[-1]['outcome'] if attempts and attempts[-1]['outcome']!='ok' else 'normalize_or_source_failure'
        if name in PRIMARY:
            evidence=contract.source_evidence(src,data,now)
            obs=curr[name]; ages=[minutes(t, data['generated_at']) for t,_,_ in obs.values()]
            row['observation_age_minutes']={'n':len(ages),'min':min(ages) if ages else None,'max':max(ages) if ages else None}
            row['timestamped_recent']=sum(a<=contract.OBSERVATION_RECENT_MINUTES for a in ages) if evidence['fresh'] else 0
            row['timestamped_historical']=sum(not evidence['fresh'] or a>contract.OBSERVATION_RECENT_MINUTES for a in ages if a<=contract.HISTORY_EXPIRE_MINUTES) if evidence['historical'] else 0
            row['timestamped_unavailable']=len(ages)-row['timestamped_recent']-row['timestamped_historical']
            if name in ('cbp','cbsa'):
                direction='us' if name=='cbp' else 'ca'
                row['inspection_coverage']={}
                for _,category in source_coverage.CATEGORIES:
                    labels=[source_coverage.cell(data,direction,k,category,now) for k in contract.IDS]
                    # Consume the existing evidence matrix; never derive lane operation.
                    counts={'current':0,'old':0,'unavailable':0,'closure_reported':0,'not_published':0,'agency_na':0}
                    for label in labels:
                        state_key=('current' if label.startswith('Recent (') else 'old' if label.startswith(('Older observation','Source/snapshot old','Old port status','Older closure report')) else 'closure_reported' if label in ('Port closure reported','Lane closure reported') else 'not_published' if label=='Not published' else 'agency_na' if label=='Agency field N/A' else 'unavailable')
                        counts[state_key]+=1
                    row['inspection_coverage'][category]={**counts,'comparable':counts['current']>=2} 
            # Never label a reused or failed check unchanged. The previous snapshot must
            # actually contain a successful uncached retrieval with a preceding clock.
            if state=='fetched' and source_state(previous,name) in ('fetched','cached'):
                prior_src=previous['sources'][name]
                prior=stamp(prior_src.get('retrieved_at'))
                gap=minutes(prior,row['retrieved_at'])
                if gap is not None and 0<gap<=40:
                    advances=[minutes(prev[name][k][0],obs[k][0]) for k in set(obs)&set(prev[name]) if obs[k][0]>prev[name][k][0]]
                    row['comparison']={**compare(obs,prev[name]),'previous_successful_check_at':prior,'gap_minutes':gap,
                        'advancement_minutes':{'n':len(advances),'min':min(advances) if advances else None,'max':max(advances) if advances else None}}
                    delta=row['comparison']
                    row['change']='regressed' if delta['regressed'] else 'coverage_changed' if delta['missing'] or delta['new'] else 'advanced' if delta['advanced'] else 'value_only' if delta['values_changed'] else 'unchanged' if delta['matched'] else 'unknown'
            row.setdefault('change','unknown')
        out['sources'][name]=row
    if model is not None:
        try:
            from scripts.capture_forecast import shadow
        except ModuleNotFoundError:
            from capture_forecast import shadow
        out['shadow']=shadow(data, previous, model)
    return out


def write_record(path, value):
    raw=(json.dumps(value, separators=(',',':'), allow_nan=False)+'\n').encode()
    if len(raw)>MAX_BYTES: raise ValueError('diagnostics exceeds budget')
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+'.tmp');tmp.write_bytes(raw);tmp.replace(path)


def safe_emit(path, data, capture, model_path):
    try:
        try: model=json.loads(Path(model_path).read_text())
        except (OSError,ValueError): model=None
        value=record(data,capture.previous,capture)
        if model is not None:
            try:
                from scripts.capture_forecast import shadow
            except ModuleNotFoundError:
                from capture_forecast import shadow
            try: value['shadow']=shadow(data,capture.previous,model)
            except Exception: value['shadow_status']='unavailable'
        else: value['shadow_status']='model_unavailable'
        write_record(path,value)
        return True
    except Exception:
        # Never include exception messages or URLs; no effect on the live snapshot.
        print('WARNING: Optional Nexus collection diagnostics unavailable.')
        return False
