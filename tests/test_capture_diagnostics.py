import copy,csv,json,tempfile,unittest
from contextlib import nullcontext
from datetime import datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from scripts import capture_diagnostics as d, capture_forecast as f, analyze_capture, capture_history as history
from scripts.validate_snapshot import validate
from test_fetch import CBP,CBSA_CSV,CBSA_HTML,mod

BASE=datetime(2026,12,1,12,tzinfo=timezone.utc)
def iso(minutes):return (BASE+timedelta(minutes=minutes)).isoformat().replace('+00:00','Z')
def snap(at,obs,previous=None,cache=False,failed=False):
    src={'status':'error' if failed else 'ok','retrieved_at':iso(at),'last_success_at':iso(at),'coverage':3}
    if cache:src['cache_reused']=True;src['retrieved_at']=iso(previous);src['last_success_at']=iso(previous)
    return {'schema':'nexus-live-v2','generated_at':iso(at),'collection':{'run_id':str(at+1000),'trigger':'schedule','previous_snapshot_at':iso(previous) if previous is not None else None,'configured_interval_minutes':10},'sources':{'cbp':dict(src),'cbsa':dict(src),'dwt':dict(src)},'directions':{k:{p:{'standard':{'status':'reported','minutes':0,'observation_at':iso(obs)}} for p in ('ambassador','tunnel','gordie')} for k in ('ca','us')},'supplemental':{'dwt':{k:{'observation_at':iso(obs),'lane_counts':{'nexus':1},'travel_time_category':'low'} for k in ('ca','us')}}}

class CaptureTests(unittest.TestCase):
    def test_same_snapshot_and_no_network(self):
        capture=d.Capture()
        with patch.object(mod,'now_utc',return_value=iso(100)),patch.object(mod,'get_text',side_effect=AssertionError('network')) as get:
            a=mod.collect(json.dumps(CBP),CBSA_CSV);b=mod.collect(json.dumps(CBP),CBSA_CSV,diagnostics=capture)
        self.assertEqual(a,b);get.assert_not_called();self.assertEqual(sum(map(len,capture.attempts.values())),0)
    def test_same_fetch_count_and_original_exception(self):
        calls=[]
        def fail(url):calls.append(url);raise HTTPError(url,429,'SECRET_PAYLOAD',{},None)
        c=d.Capture()
        with patch.dict('os.environ',{'ONTARIO_511_API_KEY':'SECRET_KEY'}),patch.object(mod,'get_text',side_effect=fail),patch.object(mod,'now_utc',return_value=iso(100)):
            a=mod.collect();expected=len(calls);calls.clear();b=mod.collect(diagnostics=c)
        self.assertEqual(a,b);self.assertEqual(len(calls),expected);self.assertEqual(sum(map(len,c.attempts.values())),expected)
        s=json.dumps(d.record(b,None,c));self.assertNotIn('SECRET',s);self.assertNotIn('http',s.replace('http_',''));self.assertIn('rate_limited',s)
    def test_cbsa_stage_path_and_request_parity(self):
        for scenario in ('csv_ok','csv_parse_failure','csv_transport_failure','both_fail'):
            with self.subTest(scenario=scenario):
                def fixture(url):
                    if url == mod.CBSA_CSV_URL:
                        if scenario in ('csv_transport_failure','both_fail'):
                            raise HTTPError(url,503,'PRIVATE',{},None)
                        return CBSA_CSV if scenario=='csv_ok' else 'PRIVATE_INVALID_CSV'
                    if url == mod.CBSA_HTML_URL:
                        if scenario=='both_fail': raise HTTPError(url,429,'PRIVATE',{},None)
                        return 'SYNTHETIC_HTML'
                    raise HTTPError(url,503,'PRIVATE',{},None)
                capture=d.Capture()
                with patch.object(mod,'CBSA_WAIT_ENDPOINTS',((mod.CBSA_CSV_URL,'csv'),(mod.CBSA_HTML_URL,'html'))),patch.object(mod,'get_text',side_effect=fixture) as get,patch.object(mod,'normalize_cbsa_html',return_value=mod.normalize_cbsa_csv(CBSA_CSV)),patch.object(mod,'now_utc',return_value=iso(100)):
                    a=mod.collect();calls=list(get.call_args_list);get.reset_mock()
                    b=mod.collect(diagnostics=capture)
                    self.assertEqual(calls,get.call_args_list);self.assertEqual(a,b)
                path=d.record(b,None,capture)['sources']['cbsa']['retrieval_path']
                self.assertEqual(path[0]['endpoint'],'csv')
                self.assertEqual(len(path),1 if scenario=='csv_ok' else 2)
                if scenario=='csv_parse_failure':
                    self.assertEqual(path[0]['transport'],'ok')
                    self.assertNotEqual(path[0]['normalization'],'ok')
                    self.assertEqual(path[0]['fallback_reason'],'normalization_failure')
                if scenario in ('csv_transport_failure','both_fail'):
                    self.assertEqual(path[0]['fallback_reason'],'transport_failure')
                    self.assertEqual(path[0]['normalization'],'not_attempted')
                self.assertNotIn('PRIVATE',json.dumps(path))
    def test_privacy_allowlist_and_size(self):
        a=snap(0,-1);b=snap(20,5,0);b['collection'].update(run_id='PRIVATE_ID',trigger='PRIVATE_TRIGGER');b['sources']['cbp'].update(url='https://private?token=PRIVATE',error='PRIVATE_ERROR');b['supplemental']['extra']={'description':'PRIVATE_BODY'}
        with patch.dict('os.environ',{'GITHUB_SHA':'PRIVATE_REV'}):v=d.record(b,a,d.Capture(),{'sources':{}})
        raw=json.dumps(v);self.assertNotIn('PRIVATE',raw);self.assertNotIn('https://',raw);self.assertLess(len(raw),16384);self.assertIsNone(v['run_id']);self.assertIsNone(v['revision']);self.assertEqual(v['sources']['cbp']['change'],'advanced');self.assertEqual(v['sources']['cbp']['comparison']['advanced'],3)
    def test_cache_and_fail_never_unchanged(self):
        a=snap(0,-1);b=snap(10,-1,0,cache=True);self.assertEqual(d.record(b,a)['sources']['cbp']['change'],'unknown')
        b=snap(20,-1,0,failed=True);self.assertEqual(d.record(b,a)['sources']['cbp']['change'],'unknown')
    def test_optional_failure_isolated_and_budget(self):
        c=d.Capture();a=snap(0,-1)
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/'diag.json';self.assertTrue(d.safe_emit(p,a,c,Path(td)/'absent'));self.assertEqual(json.loads(p.read_text())['shadow_status'],'model_unavailable')
            with self.assertRaises(ValueError):d.write_record(p,{'x':'x'*17000})
            self.assertFalse(d.safe_emit(Path(td)/'missing'/'diag.json',{},c,Path(td)/'absent'))
    def test_transition_bounds_missing_cache_regressions(self):
        a=snap(0,-1);b=snap(20,5,0);event,reason=f.bounds(a,b,'cbp');self.assertEqual(reason,'advanced');self.assertEqual(f.interval(*event),20)
        self.assertEqual(f.bounds(a,snap(20,-2,0),'cbp')[1],'incomparable')
        self.assertEqual(f.bounds(a,snap(20,5,-20),'cbp')[1],'gap')
        self.assertEqual(f.bounds(a,snap(10,-1,0,cache=True),'cbp')[1],'not_two_successes')
        self.assertEqual(f.bounds(a,snap(20,5,0,failed=True),'cbp')[1],'not_two_successes')
        c=copy.deepcopy(b);del c['directions']['us']['tunnel'];self.assertEqual(f.bounds(a,c,'cbp')[1],'incomparable')
    def test_chronological_holdout_and_abstention(self):
        rows=[{'anchor':BASE+timedelta(hours=i),'lower':40.,'upper':60.,'phase':0.,'condition':'weekday_day'} for i in range(24)]
        out,model=f.evaluate(rows);self.assertEqual(out['train'],16);self.assertEqual(out['holdout'],8);self.assertIn(out['selected'],f.MODELS);self.assertEqual(model['confidence'],'provisional')
        later=[dict(r,lower=600.,upper=620.) for r in rows[16:]]
        bad,_=f.evaluate(rows[:16]+later);self.assertIsNone(bad['selected']);self.assertEqual(bad['metrics']['rolling_median']['certain_coverage'],0)
        self.assertIsNone(f.evaluate(rows[:5])[0]['selected'])
        a=snap(0,-1);o=f.forecast(a,'cbp',{'sources':{}});self.assertIsNone(o['window_start']);self.assertEqual(o['confidence'],'insufficient_evidence')
    def test_archive_dedup_discontinuity(self):
        a=snap(0,-1);b=snap(20,5,0);c=snap(200,190,180)
        out,model=analyze_capture.analyze([c,b,a,b]);self.assertEqual(out['snapshots'],3);self.assertEqual(out['duplicates'],1);self.assertEqual(out['linked_intervals'],1);self.assertEqual(out['unlinked_intervals'],1);self.assertIsNone(model['sources']['cbp']['model'])


class CbsaReasonTests(unittest.TestCase):
    stamp = '2026-11-18 12:15 EST'
    header = 'Port of entry,Commercial flow,Travellers flow,Updated\n'
    duplicate = ('Ambassador Bridge,No Delay,10 minutes,2026-11-18 12:15 EST\n'
                 'Ambassador Bridge,No Delay,20 minutes,2026-11-18 12:15 EST\n')
    invalid = 'Windsor Tunnel,No Delay,No Delay,PRIVATE_INVALID_TIMESTAMP\n'

    def run_collection(self, csv_text, html_text=CBSA_HTML, *, previous=None, capture=None, clock=None, legacy=True):
        def fixture(url):
            if url == mod.CBSA_CSV_URL:
                if isinstance(csv_text, Exception): raise csv_text
                return csv_text
            if url == mod.CBSA_HTML_URL:
                if isinstance(html_text, Exception): raise html_text
                return html_text
            if url == mod.CBP_URL: return json.dumps(CBP)
            raise HTTPError(url,503,'PRIVATE',{},None)
        # Legacy CSV-first fixtures remain explicit; new tests exercise the actual default.
        order=patch.object(mod,'CBSA_WAIT_ENDPOINTS',((mod.CBSA_CSV_URL,'csv'),(mod.CBSA_HTML_URL,'html'))) if legacy else nullcontext()
        with order, patch.dict('os.environ', {'GITHUB_RUN_ID':'1234','GITHUB_SHA':'a'*40}, clear=True), \
             patch.object(mod,'get_text',side_effect=fixture) as get, \
             patch.object(mod,'now_utc',return_value=clock or iso(100)):
            out=mod.collect(previous=previous,diagnostics=capture)
        calls=[call.args[0] for call in get.call_args_list]
        return out,calls

    def test_failure_reason_matrix_and_request_parity(self):
        for reason,raw in (
            ('insufficient_structure','PRIVATE'),
            ('no_matching_crossing',self.header+'Other crossing,No Delay,No Delay,'+self.stamp),
            ('invalid_timestamp',self.header+self.invalid),
            ('duplicate_conflict',self.header+self.duplicate),
            ('mixed_rejections',self.header+self.invalid+self.duplicate),
            ('other','X'* (csv.field_size_limit()+1)),
        ):
            with self.subTest(reason=reason):
                c=d.Capture()
                a,calls=self.run_collection(raw)
                b,with_calls=self.run_collection(raw,capture=c)
                self.assertEqual(a,b); self.assertEqual(calls,with_calls)
                self.assertEqual([x for x in calls if x in (mod.CBSA_CSV_URL,mod.CBSA_HTML_URL)], [mod.CBSA_CSV_URL,mod.CBSA_HTML_URL])
                self.assertEqual(b['sources']['cbsa']['coverage'],3)
                self.assertEqual(len(c.attempts['cbsa']),2)
                path=c.cbsa_path
                self.assertEqual(path[0]['normalization_reason'],reason)
                self.assertEqual(path[0]['fallback_reason'],'normalization_failure')
                self.assertNotIn('normalization_reason',path[1])
                c.started=iso(99)  # Match the synthetic assembly clock.
                with patch.dict('os.environ', {'GITHUB_SHA':'a'*40}):
                    sidecar=d.record(b,None,c)
                self.assertEqual(sidecar['schema'],'nexus-capture-diagnostics-v1')
                self.assertNotIn('PRIVATE',json.dumps(sidecar))
                projected=history.collection(sidecar)
                self.assertIsNotNone(projected)
                self.assertEqual(projected['sources']['cbsa']['retrieval_path'][0]['normalization_reason'],reason)
                legacy=copy.deepcopy(sidecar)
                for step in legacy['sources']['cbsa']['retrieval_path']:
                    step.pop('normalization_reason',None)
                projected['sources']['cbsa']['retrieval_path'][0].pop('normalization_reason')
                self.assertEqual(projected,history.collection(legacy))
                self.assertLess(len(history.encode(sidecar)),d.MAX_BYTES)
                if reason!='other':
                    with self.assertRaises(ValueError) as cm: mod.normalize_cbsa_csv(raw)
                    self.assertEqual(type(cm.exception),ValueError)
                    self.assertEqual(cm.exception.args,('CBSA table has no matching dated Windsor crossings',))

    def test_success_partial_and_semantics(self):
        for raw,expected in ((CBSA_CSV,3),(self.header+self.invalid+'Ambassador Bridge,Closed,No Delay,'+self.stamp,1),
                             (self.header+'Ambassador Bridge,Not Applicable,unrecognized,'+self.stamp,1)):
            with self.subTest(coverage=expected):
                c=d.Capture();out,calls=self.run_collection(raw,capture=c)
                self.assertEqual(out['sources']['cbsa']['coverage'],expected)
                self.assertEqual([x for x in calls if x in (mod.CBSA_CSV_URL,mod.CBSA_HTML_URL)], [mod.CBSA_CSV_URL])
                self.assertNotIn('normalization_reason',c.cbsa_path[0])
        self.assertEqual(mod.normalize_cbsa_csv(CBSA_CSV),mod.normalize_cbsa_html(CBSA_HTML))
        port=mod.normalize_cbsa_csv('Ambassador Bridge,Closed,No Delay,'+self.stamp)['ambassador']
        self.assertEqual(port['commercial']['status'],'closed');self.assertIsNone(port['commercial']['minutes'])
        self.assertEqual(port['standard']['minutes'],0);self.assertEqual(port['standard']['observation_at'],'2026-11-18T17:15:00Z')
        unknown=mod.normalize_cbsa_csv('Ambassador Bridge,Not Applicable,unrecognized,'+self.stamp)['ambassador']
        for category in ('standard','commercial'):
            self.assertEqual(unknown[category]['status'],'unavailable');self.assertIsNone(unknown[category]['minutes'])

    def test_transport_and_both_fail(self):
        c=d.Capture();err=HTTPError(mod.CBSA_CSV_URL,429,'PRIVATE',{},None)
        out,calls=self.run_collection(err,'<table></table>',capture=c)
        self.assertEqual(c.cbsa_path[0]['transport'],'rate_limited');self.assertNotIn('normalization_reason',c.cbsa_path[0])
        # A provider rate limit is a stop, not permission to try another format.
        self.assertEqual(len(c.cbsa_path),1)
        self.assertEqual(out['sources']['cbsa']['status'],'error');self.assertEqual(out['directions']['ca'],{})
        self.assertEqual(len(c.attempts['cbsa']),1)
        self.assertEqual(len(c.attempts['cbsa_hours']),0)

    def test_cache_and_stale_retention(self):
        now=datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')
        prior,_=self.run_collection(CBSA_CSV,clock=now)
        c=d.Capture();out,calls=self.run_collection('PRIVATE',previous=prior,capture=c,clock=now)
        self.assertTrue(out['sources']['cbsa']['cache_reused']);self.assertEqual(c.cbsa_path,[])
        self.assertEqual(c.attempts['cbsa'],[]);self.assertNotIn(mod.CBSA_CSV_URL,calls)
        old=copy.deepcopy(prior);stamp=(datetime.now(timezone.utc)-timedelta(minutes=15)).isoformat(timespec='seconds').replace('+00:00','Z')
        old['generated_at']=stamp;old['sources']['cbsa']['retrieved_at']=stamp;old['sources']['cbsa']['last_success_at']=stamp
        c=d.Capture();out,_=self.run_collection('PRIVATE','<table></table>',previous=old,capture=c,clock=now)
        self.assertEqual(out['sources']['cbsa']['status'],'error');self.assertTrue(out['sources']['cbsa']['retained_previous'])
        self.assertEqual(out['sources']['cbsa']['last_success_at'],stamp);self.assertEqual(out['directions']['ca'],prior['directions']['ca'])
        self.assertEqual(len(c.attempts['cbsa']),2)

    def test_allowlist_and_optional_failure(self):
        c=d.Capture();c.note_cbsa('csv','ok','invalid_payload',1,'PRIVATE')
        self.assertEqual(c.cbsa_path[0]['normalization_reason'],'other')
        c.note_cbsa('html','ok','ok',1,'duplicate_conflict');self.assertNotIn('normalization_reason',c.cbsa_path[1])
        c.note_cbsa('csv','ok','invalid_payload',1,'invalid_timestamp');self.assertEqual(len(c.cbsa_path),2)
        c=d.Capture();c.note_cbsa('csv','ok','invalid_payload',1);self.assertNotIn('normalization_reason',c.cbsa_path[0])
        a,calls=self.run_collection(self.invalid)
        with patch.object(d.Capture,'note_cbsa',side_effect=RuntimeError('PRIVATE')):
            b,with_calls=self.run_collection(self.invalid,capture=d.Capture())
        self.assertEqual(a,b);self.assertEqual(calls,with_calls)

    def test_html_first_actual_order_and_matched_observations(self):
        self.assertEqual(mod.CBSA_WAIT_ENDPOINTS,((mod.CBSA_HTML_URL,'html'),(mod.CBSA_CSV_URL,'csv')))
        partial='<table><tr><td>Ambassador Bridge</td><td>Closed</td><td>No Delay</td><td>'+self.stamp+'</td></tr></table>'
        err=HTTPError(mod.CBSA_HTML_URL,503,'PRIVATE',{},None)
        for label,html,csv_data,coverage,order,reason in (
            ('success',CBSA_HTML,CBSA_CSV,3,['html'],None),
            ('partial',partial,CBSA_CSV,1,['html'],None),
            ('normalization','<table></table>',CBSA_CSV,3,['html','csv'],'normalization_failure'),
            ('transport',err,CBSA_CSV,3,['html','csv'],'transport_failure'),
            ('both_fail','<table></table>','PRIVATE',0,['html','csv'],'normalization_failure'),
        ):
            with self.subTest(label=label):
                c=d.Capture()
                out,calls=self.run_collection(csv_data,html,capture=c,legacy=False)
                plain,plain_calls=self.run_collection(csv_data,html,legacy=False)
                self.assertEqual(out,plain);self.assertEqual(calls,plain_calls)
                self.assertEqual([x['endpoint'] for x in c.cbsa_path],order)
                self.assertEqual([url for url in calls if url in (mod.CBSA_HTML_URL,mod.CBSA_CSV_URL)],
                                 [dict(html=mod.CBSA_HTML_URL,csv=mod.CBSA_CSV_URL)[e] for e in order])
                self.assertEqual(len(c.attempts['cbsa']),len(order))
                self.assertEqual(c.cbsa_path[0]['fallback_reason'],reason)
                if len(order)==2:self.assertIsNone(c.cbsa_path[1]['fallback_reason'])
                if label=='normalization':self.assertEqual(c.cbsa_path[0]['normalization_reason'],'insufficient_structure')
                if label=='both_fail':self.assertEqual(c.cbsa_path[1]['normalization_reason'],'insufficient_structure')
                if coverage:
                    self.assertEqual(out['sources']['cbsa']['coverage'],coverage)
                    self.assertEqual(out['sources']['cbsa']['url'],mod.CBSA_HTML_URL if len(order)==1 else mod.CBSA_CSV_URL)
                    self.assertEqual(out['directions']['ca'],mod.normalize_cbsa_html(partial if coverage==1 else CBSA_HTML))
                else:
                    self.assertEqual(out['sources']['cbsa']['status'],'error')
                    self.assertEqual(out['directions']['ca'],{})
                c.started=iso(99)
                with patch.dict('os.environ',{'GITHUB_SHA':'a'*40}):sidecar=d.record(out,None,c)
                projected=history.collection(sidecar)
                self.assertIsNotNone(projected)
                self.assertEqual(projected['sources']['cbsa']['retrieval_path'],sidecar['sources']['cbsa']['retrieval_path'])
                self.assertNotIn('PRIVATE',json.dumps(sidecar))
    def test_html_first_cache_and_retention(self):
        now=datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')
        prior,_=self.run_collection(CBSA_CSV,clock=now,legacy=False)
        c=d.Capture();out,calls=self.run_collection('PRIVATE','<table></table>',previous=prior,capture=c,clock=now,legacy=False)
        self.assertTrue(out['sources']['cbsa']['cache_reused']);self.assertEqual(c.cbsa_path,[])
        self.assertFalse(set(calls)&{mod.CBSA_HTML_URL,mod.CBSA_CSV_URL})
        old=copy.deepcopy(prior);stamp=(datetime.now(timezone.utc)-timedelta(minutes=15)).isoformat(timespec='seconds').replace('+00:00','Z')
        old['generated_at']=stamp;old['sources']['cbsa']['retrieved_at']=stamp;old['sources']['cbsa']['last_success_at']=stamp
        c=d.Capture();out,_=self.run_collection('PRIVATE','<table></table>',previous=old,capture=c,clock=now,legacy=False)
        self.assertEqual(out['sources']['cbsa']['status'],'error');self.assertTrue(out['sources']['cbsa']['retained_previous'])
        self.assertEqual(out['sources']['cbsa']['last_success_at'],stamp);self.assertEqual(out['directions']['ca'],prior['directions']['ca'])
        self.assertEqual(len(c.attempts['cbsa']),2)


if __name__=='__main__':unittest.main()
