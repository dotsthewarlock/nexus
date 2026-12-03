"""Deterministic shadow forecasts. No scheduler, network, or execution authority.
The target is the next detected timestamp advancement, not a border wait or
agency publication SLA. Sparse data must result in an abstention.
"""
from datetime import timedelta
import math
from statistics import median
try:
    from scripts import observation_contract as contract, capture_diagnostics as diag
except ModuleNotFoundError:
    import observation_contract as contract
    import capture_diagnostics as diag

MIN_TRAIN=12
MIN_HOLDOUT=6
MAX_GAP_MINUTES=40
MODELS=('fixed_20','rolling_median','hour_phase','conditioned')


def quantile(xs,p):
    xs=sorted(xs)
    return xs[max(0,math.ceil(len(xs)*p)-1)] if xs else None


def interval(a,b):
    return (b-a).total_seconds()/60


def bounds(previous,current,source):
    """Only linked published snapshots with valid matched timestamp advancement.
    Cached prior is a known successful actual retrieval, not a new check.
    Regressions or missing/new records are not evidence of unchanged coverage.
    """
    if not previous or current.get('collection',{}).get('previous_snapshot_at')!=previous.get('generated_at'):
        return None,'gap'
    if diag.source_state(current,source)!='fetched' or diag.source_state(previous,source) not in ('fetched','cached'):
        return None,'not_two_successes'
    a=contract.parse_time(previous['sources'][source].get('retrieved_at'))
    b=contract.parse_time(current['sources'][source].get('retrieved_at'))
    if not a or not b or not 0<interval(a,b)<=MAX_GAP_MINUTES:
        return None,'check_gap'
    x=diag.observations(previous)[source];y=diag.observations(current)[source]
    d=diag.compare(y,x)
    if not d['matched'] or d['regressed'] or d['missing'] or d['new']:
        return None,'incomparable'
    if d['advanced']:
        return (a,b),'advanced'
    return None,'value_only' if d['values_changed'] else 'unchanged'


def phase_condition(dt):
    from zoneinfo import ZoneInfo
    local=dt.astimezone(ZoneInfo('America/Toronto'))
    return ('weekend' if local.weekday()>=5 else 'weekday')+'_'+('day' if 6<=local.hour<22 else 'night')


def samples(snapshots,source):
    """One event per source check, not per crossing. Break on discontinuities.
    Keep uncertainty of both transition intervals; no interpolation of missing polls.
    """
    events=[];pairs=[];counts={};last=None;prior=None
    for row in snapshots:
        if diag.source_state(row,source)=='cached' and prior and row.get('collection',{}).get('previous_snapshot_at')==prior.get('generated_at'):
            counts['cached']=counts.get('cached',0)+1
            prior=row;continue
        transition,kind=bounds(prior,row,source)
        counts[kind]=counts.get(kind,0)+1
        if kind not in ('advanced','unchanged','value_only'): last=None
        if transition:
            a,b=transition
            if last:
                c,d=last
                pairs.append({'anchor':d,'lower':max(0,interval(d,a)),'upper':interval(d,b),'phase':b.minute+b.second/60,'condition':phase_condition(d)})
            events.append(transition);last=transition
        prior=row
    return events,pairs,counts


def predict(model,training,anchor):
    """Forecast a detection interval relative to the latest observed event.
    Hour-phase uses an empirically observed dominant hour bin; otherwise abstain.
    The simple fixed baseline is the next 20-minute check, not an agency cadence.
    """
    if model=='fixed_20':return (0.,20.)
    if not training:return None
    rows=training
    if model=='conditioned':
        rows=[r for r in rows if r['condition']==phase_condition(anchor)]
        if len(rows)<MIN_TRAIN:return None
    if model=='hour_phase':
        bins=[sum(int(r['phase']//10)==i for r in rows) for i in range(6)]
        i=max(range(6),key=lambda i:bins[i])
        if bins[i]/len(rows)<.6:return None
        minute=anchor.minute+anchor.second/60
        delta=(i*10-minute)%60
        if delta<1:delta+=60
        # Lower boundary includes a full previous check interval.
        return (max(0,delta-20),delta+10)
    # Robust median center with empirical uncertainty on either side.
    center=median((r['lower']+r['upper'])/2 for r in rows)
    lo=min(center,quantile([r['lower'] for r in rows],.1));hi=max(center,quantile([r['upper'] for r in rows],.9))
    return (max(0.,lo),max(lo,hi))


def score(window,row):
    if window is None:return None
    lo,hi=window;a,b=row['lower'],row['upper']
    return {'certain':lo<=a and hi>=b,'possible':lo<=b and hi>=a,'width':hi-lo,
            'midpoint_error':abs((lo+hi-a-b)/2)}


def evaluate(rows):
    # Frozen chronological train/holdout split. Model parameters use ONLY train.
    cut=math.floor(len(rows)*.7);train=rows[:cut];hold=rows[cut:]
    metrics={}
    for model in MODELS:
        results=[score(predict(model,train,r['anchor']),r) for r in hold]
        usable=[r for r in results if r is not None]
        metrics[model]={'evaluated':len(usable),'holdout':len(hold),
            'certain_coverage':round(sum(r['certain'] for r in usable)/len(usable),3) if usable else None,
            'possible_coverage':round(sum(r['possible'] for r in usable)/len(usable),3) if usable else None,
            'median_width_minutes':round(median(r['width'] for r in usable),2) if usable else None,
            'median_midpoint_error_minutes':round(median(r['midpoint_error'] for r in usable),2) if usable else None}
    # A conservative source-specific eligibility criterion, not probability calibration.
    # No model chosen on small samples or where the interval cannot be narrow enough.
    eligible=[]
    if len(train)>=MIN_TRAIN and len(hold)>=MIN_HOLDOUT:
        for m in MODELS[1:]:
            x=metrics[m]
            if x['evaluated']==len(hold) and x['certain_coverage']>=.6 and x['median_width_minutes']<=60:
                eligible.append(m)
    chosen=min(eligible,key=lambda m:(metrics[m]['median_midpoint_error_minutes'],metrics[m]['median_width_minutes'],MODELS.index(m))) if eligible else None
    # For production shadow, frozen train parameters plus validation diagnostics.
    # Refit only through a separate offline analysis, never an online polling action.
    model={'model':chosen,'train_count':len(train),'holdout_count':len(hold),'confidence':'provisional' if chosen else 'insufficient_evidence',
           'training':[{'lower':round(r['lower'],2),'upper':round(r['upper'],2),'phase':round(r['phase'],2),'condition':r['condition']} for r in train][-128:] if chosen else []}
    return {'train':len(train),'holdout':len(hold),'metrics':metrics,'selected':chosen},model


def forecast(data,source,model,anchor_override=None):
    out={'source':source,'generated_at':diag.stamp((data or {}).get('generated_at')),'model':None,'window_start':None,'window_end':None,
         'sample_count':0,'confidence':'insufficient_evidence','fallback_reason':'insufficient_calibration'}
    spec=model.get('sources',{}).get(source,{})
    n=diag.bounded(spec.get('train_count'),100000)
    out['sample_count']=n or 0
    # Public data never supplies model parameters. Require bounded reviewed model file.
    if spec.get('model') not in MODELS[1:] or spec.get('confidence')!='provisional' or (n or 0)<MIN_TRAIN or (diag.bounded(spec.get('holdout_count'),100000) or 0)<MIN_HOLDOUT:return out
    if diag.source_state(data,source) not in ('fetched','cached'):
        out['fallback_reason']='source_unavailable';return out
    now=contract.parse_time(data.get('generated_at'))
    trained=contract.parse_time(model.get('trained_through'))
    if not now or not trained or trained>now:
        out['fallback_reason']='model_clock_unverified';return out
    # Until a calibrated model exists no prediction is made. For a future
    # calibrated model, only an explicitly recorded timestamp advance supplies
    # the anchor; first_seen may also reflect changed values. DWT's tracker has
    # no equivalent advance summary, so it must continue to abstain here.
    tracker=data.get('collection',{}).get('observation_tracker',{}).get('summary',{}).get(source,{})
    anchor=anchor_override
    if anchor is None and tracker.get('source_fetched') is True and type(tracker.get('new_observation_times')) is int and tracker['new_observation_times']>0:
        anchor=contract.parse_time(data.get('sources',{}).get(source,{}).get('retrieved_at'))
    if not anchor or anchor>now:
        out['fallback_reason']='no_verified_detection_anchor';return out
    rows=spec.get('training',[])
    if not isinstance(rows,list) or not 0<len(rows)<=128:return out
    if any(not isinstance(r,dict) or any(type(r.get(k)) not in (int,float) or not math.isfinite(r[k]) or not 0<=r[k]<=1440 for k in ('lower','upper','phase')) or r['lower']>r['upper'] or r['phase']>=60 or r.get('condition') not in ('weekday_day','weekday_night','weekend_day','weekend_night') for r in rows):return out
    result=predict(spec['model'],rows,anchor)
    if result is None:
        out['fallback_reason']='condition_not_supported';return out
    lo,hi=result;start=anchor+timedelta(minutes=lo);end=anchor+timedelta(minutes=hi)
    if end<now or interval(anchor,end)>1440:
        out['fallback_reason']='window_elapsed';return out
    out.update(model=spec['model'],window_start=diag.stamp(start.isoformat()),window_end=diag.stamp(end.isoformat()),confidence='provisional',fallback_reason=None)
    return out


def shadow(current,previous,model):
    """Evaluate the previous forecast if a new bounded transition is observable.
    Results are descriptive only. No recommendation to dispatch or alter cadence.
    """
    out={}
    for source in diag.PRIMARY:
        event,kind=bounds(previous,current,source)
        future=forecast(current,source,model,anchor_override=event[1] if event else None)
        # A prior emitted forecast cannot be proved from an adjacent snapshot
        # alone; use archived sidecars for future long-horizon evaluation.
        # Historical chronological holdout evaluates full next-transition windows.
        out[source]={'forecast':future,'transition_status':kind,'transition_start':diag.stamp(event[0].isoformat()) if event else None,'transition_end':diag.stamp(event[1].isoformat()) if event else None}
    return out
