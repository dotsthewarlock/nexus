#!/usr/bin/env python3
"""Offline-only chronological analysis of supplied normalized Nexus archives."""
import argparse,json,statistics
from pathlib import Path
try:
    from scripts import capture_diagnostics as diag, capture_forecast as forecast, observation_contract as contract, validate_snapshot
except ModuleNotFoundError:
    import capture_diagnostics as diag
    import capture_forecast as forecast
    import observation_contract as contract
    import validate_snapshot


def stats(a):
    return {'n':len(a),'median':round(statistics.median(a),2) if a else None,'p95':round(forecast.quantile(a,.95),2) if a else None,'max':round(max(a),2) if a else None}


def analyze(rows):
    unique={};invalid=0;duplicates=0
    for d in rows:
        try:
            assert d.get('schema')=='nexus-live-v2'
            t=contract.parse_time(d.get('generated_at'));assert t
            rid=diag.ident(d.get('collection',{}).get('run_id'),r'[0-9]{1,20}');assert rid
            validate_snapshot.validate(d,now=t)
            diag.observations(d)
        except (AssertionError,ValueError,TypeError,KeyError,AttributeError):invalid+=1;continue
        if rid in unique:
            if d!=unique[rid]:raise ValueError('conflicting duplicate run')
            duplicates+=1;continue
        unique[rid]=d
    data=sorted(unique.values(),key=lambda d:contract.parse_time(d['generated_at']))
    if not data:raise ValueError('no compatible archive')
    intervals=[diag.minutes(a['generated_at'],b['generated_at']) for a,b in zip(data,data[1:]) if b.get('collection',{}).get('previous_snapshot_at')==a['generated_at']]
    report={'schema':'nexus-capture-analysis-v1','snapshots':len(data),'duplicates':duplicates,'invalid':invalid,'first':data[0]['generated_at'],'last':data[-1]['generated_at'],'linked_intervals':len(intervals),'linked_minutes':round(sum(intervals),2),'unlinked_intervals':len(data)-1-len(intervals),'run_ids':[d['collection']['run_id'] for d in data],'sources':{}}
    model={'schema':'nexus-shadow-model-v1','trained_through':data[-1]['generated_at'],'sources':{}}
    for source in diag.PRIMARY:
        events,pairs,counts=forecast.samples(data,source)
        ev,fit=forecast.evaluate(pairs)
        ages=[];first_seen=[];seen_reports=set();obs_intervals={};last={};states={};conditions={};coverage={};category_age={};schedule_counts={}
        prior=None
        for d in data:
            state=diag.source_state(d,source);states[state]=states.get(state,0)+1
            if prior is None or d.get('collection',{}).get('previous_snapshot_at')!=prior.get('generated_at'):last={}
            now=contract.parse_time(d['generated_at']);obs=diag.observations(d)[source];src=d.get('sources',{}).get(source,{})
            evidence=contract.source_evidence(src,d,now);condition=forecast.phase_condition(now);conditions[condition]=conditions.get(condition,0)+1
            recent={}
            for k,(t,v,seen) in obs.items():
                a=diag.minutes(t,d['generated_at']);ages.append(a);cat=k.split('.')[-1];category_age.setdefault(cat,[]).append(a)
                # Coverage is computed below using the existing source matrix, not an independent ranking rule.
                if evidence['fresh'] and a<=contract.OBSERVATION_RECENT_MINUTES:recent[cat]=recent.get(cat,0)+1
                if state=='fetched' and seen and (k,t,seen) not in seen_reports and diag.minutes(t,seen) is not None:
                    first_seen.append(diag.minutes(t,seen));seen_reports.add((k,t,seen))
                if state=='fetched' and k in last and t>last[k]:obs_intervals.setdefault(cat,[]).append(diag.minutes(last[k],t))
            if state=='fetched':last={k:v[0] for k,v in obs.items()}
            elif state!='cached':last={}
            for cat in ('standard','nexus','ready','commercial','fast') if source=='cbp' else ('standard','commercial') if source=='cbsa' else ():
                direction='us' if source=='cbp' else 'ca'
                qualifying=sum(diag.source_coverage.cell(d,direction,k,cat,now).startswith('Recent (') for k in contract.IDS)
                coverage[cat]=coverage.get(cat,0)+int(qualifying>=2)
            if source=='cbsa':
                schedules=d.get('supplemental',{}).get('cbsa_nexus_hours',{});schedule_source=d.get('sources',{}).get('cbsa_hours',{})
                qualified=bool(schedules) and schedule_source.get('status')=='ok' and not schedule_source.get('retained_previous') and contract.age(schedule_source.get('retrieved_at'),now)<1440
                label='published_hours_available' if qualified else 'published_hours_unverified'
                schedule_counts[label]=schedule_counts.get(label,0)+1
            prior=d
        report['sources'][source]={'states':states,'observed_transitions':len(events),'transition_outcomes':counts,'interval_samples':len(pairs),'observation_age_minutes':stats(ages),'observation_to_first_seen_minutes':stats(first_seen),'category_observation_intervals_minutes':{k:stats(v) for k,v in obs_intervals.items()},'category_age_minutes':{k:stats(v) for k,v in category_age.items()},'conditions':conditions,'published_service_window_evidence':schedule_counts,'comparison_snapshot_counts':coverage,'forecast':ev,'sampled_transition_width_minutes':stats([forecast.interval(a,b) for a,b in events])}
        model['sources'][source]=fit
    return report,model


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('directory',type=Path);p.add_argument('--report',type=Path,required=True);p.add_argument('--model',type=Path,required=True);a=p.parse_args()
    rows=[json.loads(f.read_text()) for f in sorted(a.directory.glob('*.json'))]
    report,model=analyze(rows)
    for path,v in [(a.report,report),(a.model,model)]:path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(v,indent=2,allow_nan=False)+'\n')
    print('Offline analysis:',report['snapshots'],'unique snapshots,',report['linked_intervals'],'linked intervals')
if __name__=='__main__':main()
