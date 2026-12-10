#!/usr/bin/env python3
"""Nexus RC1: normalize public CBP and CBSA observations into static JSON.

Uses the Python standard library. Run on GitHub Actions; no secrets or paid APIs.
A failed source never turns into a zero-minute reading.
"""
from __future__ import annotations

import argparse
import csv
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo
try:
    from scripts import ontario_511, source_policy, observation_history, observation_contract, validate_snapshot, capture_diagnostics, collection_policy
    from scripts.adapter_common import canonical, port_id, parse_datetime
    from scripts.cbp_adapter import normalize_cbp, normalize_lane, parse_cbp_observation, optional_integer
    from scripts.cbsa_adapter import normalize_cbsa_csv, normalize_cbsa_html, normalize_cbsa_table_rows, normalize_cbsa_nexus_hours, parse_wait, RowParser
except ModuleNotFoundError:
    import ontario_511
    import source_policy
    import observation_history
    import observation_contract
    import validate_snapshot
    import capture_diagnostics
    import collection_policy
    from adapter_common import canonical, port_id, parse_datetime
    from cbp_adapter import normalize_cbp, normalize_lane, parse_cbp_observation, optional_integer
    from cbsa_adapter import normalize_cbsa_csv, normalize_cbsa_html, normalize_cbsa_table_rows, normalize_cbsa_nexus_hours, parse_wait, RowParser

UTC = timezone.utc
EASTERN = ZoneInfo('America/Toronto')
CBP_URL = 'https://bwt.cbp.gov/api/waittimes'
CBSA_CSV_URL = 'https://www.cbsa-asfc.gc.ca/bwt-taf/bwt-eng.csv'
CBSA_HTML_URL = 'https://www.cbsa-asfc.gc.ca/bwt-taf/menu-eng.html'
CBSA_WAIT_ENDPOINTS = ((CBSA_HTML_URL, 'html'), (CBSA_CSV_URL, 'csv'))
CBSA_HOURS_URL = 'https://www.cbsa-asfc.gc.ca/data/cbsa-offices-services-bureaux-asfc-en.json'
DWT_URL = 'https://api.dwtunnel.com/api/traffic/conditionspublic'
ONTARIO_511_URL = ontario_511.ENDPOINTS['ontario511'][1]
CROSSING_NAMES = {
    'ambassador': ('ambassador bridge',),
    'tunnel': ('windsor detroit tunnel', 'detroit windsor tunnel', 'windsor tunnel'),
    'gordie': ('gordie howe international bridge',),
}
PORT_NAMES = {'ambassador': 'Ambassador Bridge', 'tunnel': 'Windsor Tunnel', 'gordie': 'Gordie Howe International Bridge'}


def now_utc():
    return datetime.now(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z')


def iso(dt):
    return dt.astimezone(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z') if dt else None


def get_text(url):
    req = Request(url, headers={
        'User-Agent': 'NexusCommuter-RC1/0.1 (public border wait feeds; no user identifiers)',
        'Accept': 'application/json,text/csv,text/html,*/*',
    })
    with urlopen(req, timeout=22) as response:
        blob = response.read(8_000_001)
        if len(blob) > 8_000_000:
            raise ValueError('Feed exceeds maximum size')
        return blob.decode('utf-8-sig', 'replace')


def normalize_dwt(text):
    return observation_contract.normalize_dwt(json.loads(text))


def normalize_ontario_events(text, observed_at=None):
    """Only broad Windsor-Essex vicinity alerts; NOT validated route impacts.

    A geographic bounding box may contain unrelated roads, so require
    401/3/EC Row road names and show 'regional advisory', not detour advice.
    """
    payload = json.loads(text)
    if not isinstance(payload, list):
        raise ValueError('Ontario 511 events payload is not an array')
    now = observed_at or datetime.now(UTC)
    out = []
    for e in payload:
        if not isinstance(e, dict):
            continue
        try:
            lat, lon = float(e.get('Latitude')), float(e.get('Longitude'))
        except (TypeError, ValueError):
            continue
        if not (42.08 <= lat <= 42.39 and -83.24 <= lon <= -82.72):
            continue
        road = str(e.get('RoadwayName') or '').strip()[:80]
        road_lc = canonical(road)
        if not any(word in road_lc for word in ('401', 'highway 3', 'hwy 3', 'ec row', 'e c row')):
            continue
        try:
            begin = int(e['StartDate'])
            end = int(e['PlannedEndDate'])
            if (begin > now.timestamp() or end < now.timestamp()):
                continue
        except (TypeError, ValueError, KeyError):
            pass  # No unsupported assumption about a missing end date.
        out.append({
            'id': str(e.get('ID') or '')[:40], 'roadway': road,
            'direction': str(e.get('DirectionOfTravel') or '')[:40],
            'description': str(e.get('Description') or '')[:280],
            'type': str(e.get('EventType') or '')[:60],
            'is_full_closure': e.get('IsFullClosure') is True,
            'severity': str(e.get('Severity') or '')[:60],
            'latitude': lat, 'longitude': lon,
        })
    return out[:30]


def empty_snapshot():
    return {
        'schema': 'nexus-live-v2',
        'generated_at': now_utc(),
        'collection': {
            # Used for diagnostics only; not proof that a scheduled trigger is healthy.
            'trigger': os.environ.get('GITHUB_EVENT_NAME', 'local')[:30],
            'run_id': os.environ.get('GITHUB_RUN_ID', '')[:30] or None,
            'configured_interval_minutes': collection_policy.COLLECTION['target_minutes' if collection_policy.POLICY['phase_discovery']['enabled'] else 'native_interval_minutes'],
            'previous_snapshot_at': None,
        },
        'sources': {},
        'supplemental': {'dwt': {}, 'ontario511_events': [], 'ontario511_construction': [],
                         'ontario511_road_conditions': [], 'ontario511_alerts': [], 'cbsa_nexus_hours': {}},
        'directions': {'us': {}, 'ca': {}},
        'disclaimer': 'Official border inspection wait estimates only; road approach delays excluded.',
    }


def validated_previous(payload):
    """Only an older Nexus snapshot can supply clearly labeled last-known reports.

    A failed/blank/non-Nexus response must never become a new source of truth.
    """
    if not isinstance(payload, dict) or payload.get('schema') != 'nexus-live-v2':
        return None
    if not all(isinstance(payload.get(key), dict) for key in ('sources', 'directions', 'supplemental')):
        return None
    try:
        dt = datetime.fromisoformat(payload['generated_at'].replace('Z', '+00:00'))
        if dt.tzinfo is None:
            return None
        elapsed = (datetime.now(UTC) - dt.astimezone(UTC)).total_seconds()
        if elapsed < -120 or elapsed > 48 * 3600:
            return None
    except (TypeError, ValueError, KeyError, AttributeError):
        return None
    try:
        validate_snapshot.validate(payload)
    except (ValueError,TypeError,KeyError,AttributeError):
        return None
    return payload


def successful_before(previous, key, max_minutes):
    """Provenance of last successful retrieval; failed retries never advance it."""
    if previous is None:
        return None
    src = previous['sources'].get(key)
    if not isinstance(src, dict):
        return None
    if src.get('status') != 'ok' and src.get('retained_previous') is not True:
        return None
    stamp = src.get('last_success_at') or (src.get('retrieved_at') if src.get('status') == 'ok' else None)
    try:
        dt = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
        if dt.tzinfo is None:
            return None
        elapsed = (datetime.now(UTC) - dt.astimezone(UTC)).total_seconds()
        if elapsed < -120 or elapsed > max_minutes * 60:
            return None
    except (AttributeError, ValueError, TypeError):
        return None
    return stamp


def retain_on_failure(result, previous):
    """Preserve raw historical values only after source failure, never mark fresh.

    Client decision logic handles source status=error as OLD, not as a current
    measurement; stale port closures and NEXUS statuses do not count as live.
    """
    if previous is None:
        return
    directions={'cbp':'us','cbsa':'ca'}
    supplemental={'dwt':'dwt','cbsa_hours':'cbsa_nexus_hours',
        **{key: field for key, (_, _, field) in ontario_511.ENDPOINTS.items()}}
    for key in (*directions, *supplemental):
        source=result['sources'].get(key, {})
        if source.get('status') != 'error':
            continue
        # Retain up to two skipped collection cycles after a supplemental failure.
        # The retained value is explicitly historical (source status remains error).
        ttl = (120 if key in directions else 2880 if key == 'cbsa_hours'
               else max(30, 2 * source_policy.MIN_CHECK_INTERVAL_MINUTES.get(key, 10)))
        prior_success=successful_before(previous,key,ttl)
        if not prior_success:
            continue
        if key in directions:
            old=previous['directions'].get(directions[key])
            if not isinstance(old,dict) or not old:
                continue
            result['directions'][directions[key]]=old
            source['coverage']=len(old)
        else:
            name=supplemental[key]
            old=previous['supplemental'].get(name)
            if not isinstance(old, (list,dict)) or not old:
                continue
            result['supplemental'][name]=old
            source['coverage']=len(old)
        source['retained_previous']=True
        source['last_success_at']=prior_success


def collect(cbp_text=None, cbsa_text=None, cbsa_format='auto', dwt_text=None, ontario_events_text=None, cbsa_hours_text=None, previous=None, diagnostics=None, attempt_plan=None):
    previous=validated_previous(previous)
    if diagnostics is not None: diagnostics.previous=previous
    limits=collection_policy.ATTEMPT_LIMITS if attempt_plan is None else attempt_plan
    if set(limits)!=set(collection_policy.ATTEMPT_LIMITS) or any(type(n) is not int or not 0<=n<=collection_policy.ATTEMPT_LIMITS[k] for k,n in limits.items()):
        raise ValueError('invalid source reservation')
    attempted = {name: 0 for name in limits}
    rate_limited_providers=set()
    deferred=set()
    def provider(name):
        return 'cbsa' if name in ('cbsa','cbsa_hours') else 'ontario511' if name.startswith('ontario511') else name
    def fetch(name,url):
        if attempted[name] >= limits[name] or provider(name) in rate_limited_providers:
            if attempted[name]==0: deferred.add(name)
            raise RuntimeError('source policy deferred')
        attempted[name] += 1
        try:
            return get_text(url) if diagnostics is None else diagnostics.fetch(name,get_text,url)
        except Exception as exc:
            if capture_diagnostics.classify_error(exc)=='rate_limited':
                rate_limited_providers.add(provider(name))
            raise
    result = empty_snapshot()
    result['collection']['previous_snapshot_at'] = previous['generated_at'] if previous else None
    if cbp_text is None and source_policy.reuse_cached_source(result, previous, 'cbp', 'directions', 'us'):
        pass
    else:
        try:
            cbp = normalize_cbp(cbp_text if cbp_text is not None else fetch('cbp',CBP_URL))
            result['directions']['us'] = cbp
            stamp=now_utc()
            result['sources']['cbp'] = {'status': 'ok', 'retrieved_at': stamp, 'last_success_at': stamp, 'url': CBP_URL,
                                        'coverage': len(cbp)}
        except Exception as exc:
            result['sources']['cbp'] = {'status': 'error', 'retrieved_at': now_utc(), 'url': CBP_URL,
                                        'error': type(exc).__name__}

    # Prefer the proven official HTML table; fall back once to official CSV.
    # Both adapters and existing partial-coverage acceptance remain unchanged.
    if cbsa_text is None and source_policy.reuse_cached_source(result, previous, 'cbsa', 'directions', 'ca'):
        pass
    else:
        issues = []
        candidates = CBSA_WAIT_ENDPOINTS
        if cbsa_text is not None:
            candidates = [('fixture:cbsa', cbsa_format if cbsa_format != 'auto' else 'csv')]
        for url, mode in candidates:
            if cbsa_text is None and attempted['cbsa']>=limits['cbsa']: break
            # Optional stage evidence; keep original fallback and response semantics.
            trace = diagnostics is not None and cbsa_text is None
            started = time.monotonic() if trace else None
            transport, normalization = 'other', 'not_attempted'
            normalization_reason = None
            try:
                raw = cbsa_text if cbsa_text is not None else fetch('cbsa',url)
                transport = 'ok'
                if mode == 'csv':
                    data = normalize_cbsa_csv(raw)
                else:
                    data = normalize_cbsa_html(raw)
                normalization = 'ok'
                result['directions']['ca'] = data
                stamp=now_utc()
                result['sources']['cbsa'] = {'status': 'ok', 'retrieved_at': stamp, 'last_success_at': stamp,
                                             'url': url if not url.startswith('fixture:') else CBSA_CSV_URL,
                                             'coverage': len(data)}
                break
            except Exception as exc:
                if trace:
                    try:
                        if transport != 'ok': transport = capture_diagnostics.classify_error(exc)
                        elif normalization != 'ok':
                            normalization = 'invalid_payload' if isinstance(exc,(ValueError,TypeError,KeyError)) else 'other'
                            normalization_reason = 'other'
                            normalization_reason = getattr(exc, 'cbsa_normalization_reason', None) or 'other'
                    except Exception:
                        pass
                issues.append(f'{mode}: {type(exc).__name__}')
                if capture_diagnostics.classify_error(exc)=='rate_limited': break
            finally:
                if trace:
                    try: diagnostics.note_cbsa(mode, transport, normalization, min(600000, max(0, round((time.monotonic()-started)*1000))), normalization_reason=normalization_reason)
                    except Exception: pass
        if 'cbsa' not in result['sources']:
            result['sources']['cbsa'] = {'status': 'error', 'retrieved_at': now_utc(),
                                        'url': candidates[0][0] if cbsa_text is None else CBSA_CSV_URL, 'error': '; '.join(issues)[:300]}
    # NEXUS posted hours are schedules, not live conditions. Use the prior
    # verified version for up to a day; do not re-fetch every 10-minute cycle.
    fixture_mode = cbp_text is not None or cbsa_text is not None
    cached_hours=observation_contract.reusable_hours(previous, datetime.now(UTC)) if previous and not fixture_mode else None
    if cbsa_hours_text is None and cached_hours:
        result['supplemental']['cbsa_nexus_hours']=cached_hours['records']
        result['sources']['cbsa_hours']={**cached_hours['source'], 'url':CBSA_HOURS_URL, 'coverage':len(cached_hours['records'])}
    else:
        try:
            if cbsa_hours_text is not None or not fixture_mode:
                hours = normalize_cbsa_nexus_hours(cbsa_hours_text if cbsa_hours_text is not None else fetch('cbsa_hours',CBSA_HOURS_URL))
                result['supplemental']['cbsa_nexus_hours'] = hours
                stamp=now_utc()
                result['sources']['cbsa_hours'] = {'status': 'ok', 'retrieved_at': stamp,
                    'last_success_at':stamp,'url': CBSA_HOURS_URL, 'coverage': len(hours)}
            else:
                result['sources']['cbsa_hours'] = {'status': 'not_collected', 'url': CBSA_HOURS_URL}
        except Exception as exc:
            result['sources']['cbsa_hours'] = {'status': 'error', 'retrieved_at': now_utc(),
                'url': CBSA_HOURS_URL, 'error': type(exc).__name__}
    # DWT is a supplemental operator feed, not a replacement for inspection waits.
    # Tests with explicit CBP/CBSA fixture inputs never make external requests.
    fixture_mode = cbp_text is not None or cbsa_text is not None
    if not fixture_mode and dwt_text is None and source_policy.reuse_cached_source(result, previous, 'dwt', 'supplemental', 'dwt'):
        pass
    else:
        try:
            if dwt_text is not None or not fixture_mode:
                result['supplemental']['dwt'] = normalize_dwt(dwt_text if dwt_text is not None else fetch('dwt',DWT_URL))
                stamp=now_utc()
                result['sources']['dwt'] = {'status': 'ok', 'retrieved_at': stamp, 'last_success_at': stamp,
                                             'url': DWT_URL, 'coverage': len(result['supplemental']['dwt'])}
            else:
                result['sources']['dwt'] = {'status': 'not_collected', 'url': DWT_URL}
        except Exception as exc:
            result['sources']['dwt'] = {'status': 'error', 'retrieved_at': now_utc(), 'url': DWT_URL,
                                        'error': type(exc).__name__}
    # The key only exists in this server-side GitHub Actions process.
    key = os.getenv('ONTARIO_511_API_KEY', '').strip()
    fixture_inputs = {'ontario511': ontario_events_text}
    for name, (kind, endpoint, field) in ontario_511.ENDPOINTS.items():
        raw_fixture = fixture_inputs.get(name)
        if (raw_fixture is None and key and not fixture_mode and
                source_policy.reuse_cached_source(result, previous, name, 'supplemental', field)):
            continue
        try:
            if raw_fixture is not None or (key and not fixture_mode):
                if raw_fixture is None:
                    from urllib.parse import urlencode
                    # The credential-bearing URL is NEVER placed in output or logs.
                    request_url = endpoint + '?' + urlencode({'key': key, 'format': 'json', 'lang': 'en'})
                    raw = fetch(name,request_url)
                else:
                    raw = raw_fixture
                result['supplemental'][field] = ontario_511.normalize(raw, kind)
                stamp = now_utc()
                result['sources'][name] = {
                    'status': 'ok', 'retrieved_at': stamp, 'last_success_at': stamp,
                    'url': endpoint, 'attribution': ontario_511.ATTRIBUTION,
                    'coverage': len(result['supplemental'][field]),
                }
            else:
                result['sources'][name] = {
                    'status': 'not_collected' if fixture_mode and key else 'not_configured' if not key else 'not_collected',
                    'url': endpoint, 'attribution': ontario_511.ATTRIBUTION,
                }
        except Exception as exc:
            # Never format exception messages; urllib errors can contain the key.
            result['sources'][name] = {
                'status': 'error', 'retrieved_at': now_utc(), 'url': endpoint,
                'attribution': ontario_511.ATTRIBUTION, 'error': type(exc).__name__,
            }
    # Deferred requests never receive a fabricated retrieval timestamp.
    if attempt_plan is not None or deferred:
        for name,n in limits.items():
            src=result['sources'].get(name,{})
            if (n==0 or name in deferred) and src.get('status')=='error' and attempted[name]==0:
                src['policy_deferred']=True
                src['error']='PolicyDeferred'
                prior=(previous or {}).get('sources',{}).get(name,{})
                if prior.get('retrieved_at'): src['retrieved_at']=prior['retrieved_at']
                else: src.pop('retrieved_at',None)
    retain_on_failure(result, previous)
    result['generated_at']=now_utc()
    observation_history.record_primary_observations(result, previous)
    prior_dwt=(previous or {}).get('collection',{}).get('dwt_observation_tracker',{})
    result['collection']['dwt_observation_tracker']=observation_contract.track_dwt(result, prior_dwt)
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--output', default='data/live.json')
    ap.add_argument('--diagnostics', help='Optional sanitized collection sidecar')
    ap.add_argument('--reservation', help='Exact verified pre-request reservation')
    ap.add_argument('--previous', help='Optional last published validated snapshot for stale-only recovery')
    ap.add_argument('--cbp-fixture')
    ap.add_argument('--cbsa-fixture')
    ap.add_argument('--cbsa-hours-fixture')
    ap.add_argument('--dwt-fixture')
    ap.add_argument('--ontario-events-fixture')
    ap.add_argument('--cbsa-format', choices=['csv', 'html'], default='csv')
    args = ap.parse_args()
    raw_cbp = Path(args.cbp_fixture).read_text(encoding='utf-8') if args.cbp_fixture else None
    raw_cbsa = Path(args.cbsa_fixture).read_text(encoding='utf-8') if args.cbsa_fixture else None
    raw_dwt = Path(args.dwt_fixture).read_text(encoding='utf-8') if args.dwt_fixture else None
    raw_ont = Path(args.ontario_events_fixture).read_text(encoding='utf-8') if args.ontario_events_fixture else None
    raw_hours = Path(args.cbsa_hours_fixture).read_text(encoding='utf-8') if args.cbsa_hours_fixture else None
    previous=None
    if args.previous and Path(args.previous).is_file():
        try:
            previous=json.loads(Path(args.previous).read_text(encoding='utf-8'))
        except (ValueError, OSError):
            print('WARNING: Prior snapshot invalid or unreadable; proceeding with fresh collection.', file=sys.stderr)
    capture = capture_diagnostics.Capture() if args.diagnostics else None
    if collection_policy.POLICY['phase_discovery']['enabled'] and not args.reservation and not (args.cbp_fixture and args.cbsa_fixture):
        raise ValueError('phase live collection requires serialized reservation')
    plan=None
    r=None
    if args.reservation:
        r=json.loads(Path(args.reservation).read_text(encoding='utf-8'))
        if r.get('schema')!='nexus-collection-admission-v1' or str(r.get('run_id'))!=os.environ.get('GITHUB_RUN_ID') or str(r.get('attempt'))!=os.environ.get('GITHUB_RUN_ATTEMPT') or r.get('revision')!=os.environ.get('GITHUB_SHA') or not isinstance(r.get('attempts'),dict):
            raise ValueError('reservation identity')
        plan=r['attempts']
    payload = collect(raw_cbp, raw_cbsa, args.cbsa_format, raw_dwt, raw_ont, raw_hours, previous, diagnostics=capture, attempt_plan=plan)
    if r is not None and collection_policy.POLICY['phase_discovery']['enabled']:
        kind=r.get('phase_request')
        payload['collection']['phase_request']=kind if kind in ('rotation','recovery') else 'fallback'
        if kind=='rotation' and str(r.get('phase_slot','')).isdigit():
            slot=int(r['phase_slot'])
            if collection_policy.phase_slot(slot,collection_policy.COLLECTION):
                payload['collection']['phase_slot_at']=iso(datetime.fromtimestamp(slot/1000,UTC))
    path = Path(args.output)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    if capture is not None:
        capture_diagnostics.safe_emit(args.diagnostics, payload, capture, Path(__file__).with_name('capture_model.json'))
    print(f'Generated {path}: ' + ', '.join(f'{k}: {v["status"]} ({v.get("coverage", 0)}/3)' for k,v in payload['sources'].items()))
    if any(payload['sources'].get(k, {}).get('status') != 'ok' or payload['sources'][k].get('coverage') != 3 for k in ('cbp','cbsa')):
        print('WARNING: One or more feeds degraded or incomplete. Missing readings are intentionally not populated.', file=sys.stderr)


if __name__ == '__main__':
    main()
