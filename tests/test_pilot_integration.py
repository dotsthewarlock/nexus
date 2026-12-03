"""Local-only integration and data integrity checks for the v0.2 pilot."""
import copy,json,unittest
from datetime import datetime,timezone,timedelta
from pathlib import Path
from unittest.mock import patch
from test_fetch import CBP, CBSA_CSV, mod
from test_rc14_sources import DWT
from scripts.observation_contract import adapt_snapshot,source_evidence,parse_time
from scripts.validate_snapshot import validate
from scripts import observation_history

ROOT=Path(__file__).resolve().parents[1]
class PilotIntegration(unittest.TestCase):
    def collect(self,previous=None,dwt=DWT):
        with patch.object(mod,'get_text',side_effect=AssertionError('Unexpected network')):
            return mod.collect(json.dumps(CBP),CBSA_CSV,'csv',dwt_text=dwt,previous=previous)
    def test_integrated_contract_and_tracker(self):
        a=self.collect();validate(a)
        self.assertEqual(a['supplemental']['dwt']['ca']['lane_counts']['nexus'],2)
        first=a['collection']['dwt_observation_tracker'];self.assertTrue(first)
        self.assertEqual(first['dwt.ca.nexus']['first_seen_at'],a['sources']['dwt']['retrieved_at'])
        b=self.collect(a);validate(b);self.assertEqual(first,b['collection']['dwt_observation_tracker'])
        c=self.collect(b,dwt='invalid');validate(c)
        self.assertEqual(c['sources']['dwt']['status'],'error');self.assertTrue(c['sources']['dwt']['retained_previous'])
        self.assertEqual(c['collection']['dwt_observation_tracker'],first)
        for source in a['sources'].values():
            if source.get('retrieved_at'): self.assertLessEqual(parse_time(source['retrieved_at']),parse_time(a['generated_at']))
    def test_failed_schedule_cache_not_promoted(self):
        previous=self.collect();stamp=mod.now_utc()
        previous['sources']['cbsa_hours']={'status':'error','retrieved_at':stamp,'last_success_at':stamp,'retained_previous':True,'coverage':1}
        previous['supplemental']['cbsa_nexus_hours']={'tunnel':{'groups':[]}}
        calls=[]
        def fake(url):
            calls.append(url)
            raise ValueError('sensitive synthetic message?key=DO_NOT_LEAK')
        with patch.dict('os.environ',{'ONTARIO_511_API_KEY':''}),patch.object(mod,'get_text',side_effect=fake):
            result=mod.collect(previous=previous)
        self.assertIn(mod.CBSA_HOURS_URL,calls)
        self.assertEqual(result['sources']['cbsa_hours']['status'],'error')
        self.assertTrue(result['sources']['cbsa_hours']['retained_previous'])
        self.assertNotIn('DO_NOT_LEAK',json.dumps(result));validate(result)
    def test_duplicate_cbsa(self):
        one='Windsor-Detroit Tunnel,35 minutes,No Delay,2026-11-18 12:15 EST'
        two='Windsor-Detroit Tunnel,35 minutes,5 minutes,2026-11-18 12:16 EST'
        self.assertEqual(mod.normalize_cbsa_csv(two+'\n'+one)['tunnel']['standard']['minutes'],5)
        with self.assertRaises(ValueError): mod.normalize_cbsa_csv(two+'\n'+two.replace('5 minutes,2026','9 minutes,2026'))
    def test_duplicate_cbp_conflict_and_partial(self):
        a=copy.deepcopy(CBP[0]); b=copy.deepcopy(a)
        b['passenger_vehicle_lanes']['standard_lanes']['delay_minutes']='9'
        data=mod.normalize_cbp(json.dumps([a,b,CBP[1]]));self.assertNotIn('ambassador',data);self.assertIn('tunnel',data)
        with self.assertRaises(ValueError): mod.normalize_cbp(json.dumps([a,b]))
    def test_validator_rejects_malformed_data(self):
        baseline=self.collect();validate(baseline)
        for field,value in [('minutes',False),('minutes',-1),('lanes_open',-1),('observation_at','bad'),('status','invented')]:
            d=copy.deepcopy(baseline);d['directions']['us']['ambassador']['standard'][field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):validate(d)
        d=copy.deepcopy(baseline);d['sources']['cbp']['retained_previous']=True
        with self.assertRaises(ValueError):validate(d)
        d=copy.deepcopy(baseline);d['supplemental']['ontario511_events']=[{'url':'https://example.invalid?key=TEST'}]
        with self.assertRaises(ValueError):validate(d)
    def test_actual_archives_and_typed_supplements(self):
        for f in (ROOT/'pilot/evidence').glob('snapshot-*.json'):
            d=json.loads(f.read_text());validate(d,now=datetime(2026,12,3,2,tzinfo=timezone.utc));types={o.type for o in adapt_snapshot(d,supplemental=True)}
            self.assertTrue({'inspection_wait','lane_count','travel_condition','schedule','advisory'}<=types)
    def test_first_seen_distinct_from_assembly(self):
        d=self.collect();d['collection'].pop('observation_tracker');d['generated_at']='2026-12-02T18:01:00Z';d['sources']['cbp']['retrieved_at']='2026-12-02T18:00:00Z'
        observation_history.record_primary_observations(d,None)
        self.assertEqual(d['collection']['observation_tracker']['records']['cbp.ambassador.standard']['first_seen_at'],'2026-12-02T18:00:00Z')
    def test_policy_shared_cases(self):
        f=json.loads((ROOT/'pilot/evidence/policy-fixtures.json').read_text());now=parse_time(f['now'])
        for row in f['cases']:
            with self.subTest(row=row['id']):self.assertEqual(source_evidence(row['source'],{'generated_at':row['snapshot']},now),row['expected'])
