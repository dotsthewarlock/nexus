"""Synthetic cross-trigger admission, failed/skipped steps, and exact reservation checks."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import TestCase
from scripts import collection_admission as a, collection_policy as p

NOW=datetime(2026,12,10,18,0,tzinfo=timezone.utc)
def before(seconds):
    return NOW-timedelta(seconds=seconds)
def row(age, rid=99, aid=5, expired=False):
    return {'id':aid,'name':a.NAME,'created_at':before(age).isoformat(),'expired':expired,
            'workflow_run':{'id':rid,'head_branch':'main','head_sha':'a'*40}}

class CollectionAdmissionTests(TestCase):
    def test_policy(self):
        self.assertEqual(p.COLLECTION['minimum_minutes'],6)
        self.assertEqual(p.COLLECTION['overdue_minutes'],12)
        self.assertEqual(p.COLLECTION['target_minutes'],11)
        self.assertEqual(p.CACHE_MINUTES['cbp'],9)
        self.assertEqual(p.ATTEMPT_LIMITS['cbsa'],2)
        self.assertEqual(sum(p.ATTEMPT_LIMITS.values()),9)
        for k,v in [('minimum_minutes',13),('overdue_minutes',10),('minimum_minutes',True)]:
            bad=deepcopy(p.POLICY);bad['collection'][k]=v
            with self.assertRaises(ValueError):p.validate(bad)
        bad=deepcopy(p.POLICY);bad['watchdog']['enabled']=False
        self.assertFalse(p.validate(bad)['watchdog']['enabled'])
        bad=deepcopy(p.POLICY);bad['phase_discovery']['enabled']=True
        with self.assertRaises(ValueError):p.validate(bad)
        workflow=(Path(__file__).resolve().parents[1]/'.github/workflows/publish.yml').read_text()
        self.assertIn("cron: '"+p.COLLECTION['native_cron']+"'",workflow)
        self.assertIn('group: pages',workflow);self.assertIn('cancel-in-progress: false',workflow)
        self.assertLess(workflow.index('Reserve collection before provider access'),workflow.index('Collect official data'))
        self.assertLess(workflow.index('collection_admission.py verify'),workflow.index('scripts/fetch_live.py --output'))
        self.assertIn('timeout-minutes: 5',workflow)
    def test_boundaries_and_failure(self):
        for age in (359,360,361):
            self.assertEqual(a.decision([row(500)],NOW,100,lambda _:before(age)),'minimum_interval' if age<360 else 'admitted')
            self.assertEqual(a.decision([],NOW,100,lambda _:None,before(age)),'minimum_interval' if age<360 else 'admitted')
        self.assertEqual(a.decision([row(1)],NOW,100,lambda _:False),'admitted')
        self.assertEqual(a.decision([row(100)],NOW,100,lambda _:None),'reservation_pending')
        self.assertEqual(a.decision([row(719)],NOW,100,lambda _:None),'reservation_pending')
        self.assertEqual(a.decision([row(720)],NOW,100,lambda _:None),'admitted')
        self.assertEqual(a.decision([row(500,rid=100)],NOW,100,lambda _:False),'reservation_already_exists')
        self.assertEqual(a.decision([row(5,expired=True)],NOW,100,lambda _:False),'history_unknown')
    def test_history_pagination_and_ambiguity(self):
        records=[row(1000,rid=100+i,aid=1000+i) for i in range(101)]
        self.assertEqual(len(a.reservation_list(lambda path:{'total_count':101,'artifacts':records[:100] if path.endswith('=1') else records[100:]})),101)
        for bad in [{'total_count':1,'artifacts':[]},{'total_count':2,'artifacts':[row(1),row(2)]},{'total_count':1001,'artifacts':[]}]:
            with self.assertRaises(ValueError):a.reservation_list(lambda _:bad)
    def test_actual_job_step_not_creation(self):
        r={'id':99,'workflow_id':a.WORKFLOW,'head_branch':'main','run_attempt':1,'head_sha':'a'*40,'status':'completed','conclusion':'success'}
        def mock(conclusion, status='completed'):
            def get(path):
                return {'total_count':1,'jobs':[{'name':'publish','run_id':99,'run_attempt':r['run_attempt'],'head_sha':'a'*40,'steps':[{'name':'Collect official data','status':status,'conclusion':conclusion,'completed_at':before(361).isoformat()}]}]} if '/jobs?' in path else r
            return get
        self.assertEqual(a.last_collection(99,mock('failure')),before(361))
        self.assertIs(a.last_collection(99,mock('skipped')),False)
        self.assertIsNone(a.last_collection(99,mock(None,'in_progress')))
        r['run_attempt']=2
        self.assertIsNone(a.last_collection(99,mock('skipped'),require_first_attempt=True))
    def test_exact_marker(self):
        self.assertTrue(a.verify(row(60),5,99,'a'*40,NOW))
        self.assertFalse(a.verify(row(61),5,99,'a'*40,NOW))
        self.assertFalse(a.verify(row(1),6,99,'a'*40,NOW))
        self.assertFalse(a.verify(row(1),5,100,'a'*40,NOW))
