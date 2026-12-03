import copy,json,tempfile,unittest
from datetime import datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from scripts import capture_diagnostics as d, capture_forecast as f, analyze_capture
from scripts.validate_snapshot import validate
from test_fetch import CBP,CBSA_CSV,mod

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
                with patch.object(mod,'get_text',side_effect=fixture) as get,patch.object(mod,'normalize_cbsa_html',return_value=mod.normalize_cbsa_csv(CBSA_CSV)),patch.object(mod,'now_utc',return_value=iso(100)):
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

if __name__=='__main__':unittest.main()
