"""Synthetic cross-module phase policy, complete journal, and provider reservations."""
from copy import deepcopy
from datetime import datetime,timedelta,timezone
from unittest import TestCase
from unittest.mock import patch
from scripts import collection_policy as p, collection_budget as b, collection_admission as a
from scripts import fetch_live as f, validate_snapshot

NOW=datetime(2026,12,10,18,0,tzinfo=timezone.utc)
def before(seconds):return NOW-timedelta(seconds=seconds)
def active():
    c=deepcopy(p.POLICY)
    c['phase_discovery'].update(enabled=True,ledger_since='2026-12-08T00:00:00Z',
        trial_start='2026-12-10T00:00:00Z',trial_days=7,stop_latched=False,
        rolling_attempt_limits={k:p.proposed_ceiling(c['collection'],v) for k,v in c['sources'].items()})
    return p.validate(c)
def row(age,rid=99,aid=5):
    return {'id':aid,'name':a.NAME,'created_at':before(age).isoformat(),'expired':False,
            'workflow_run':{'id':rid,'head_branch':'main','head_sha':'a'*40}}
def marker(r,history=None,plan=None,coverage=None):
    return {'schema':a.NAME,'run_id':r['workflow_run']['id'],'revision':'a'*40,'attempt':1,
            'coverage_since':(coverage or before(2*86400)).isoformat(),'history':history or [],
            'attempts':plan if plan is not None else dict(p.ATTEMPT_LIMITS)}

class PhaseTests(TestCase):
    def test_slot_and_authority(self):
        policy=active();c=policy['collection']
        t=int(NOW.timestamp()*1000);slot=(t//660000)*660000
        now=datetime.fromtimestamp(slot/1000+60,timezone.utc)
        self.assertTrue(p.phase_slot(slot,c))
        self.assertEqual(b.phase_admission(policy,now,now-timedelta(minutes=10),'workflow_dispatch','rotation',str(slot)),'rotation')
        self.assertEqual(b.phase_admission(policy,now,now-timedelta(minutes=10),'schedule','',''),'native_fallback_not_due')
        self.assertEqual(b.phase_admission(policy,now,now-timedelta(minutes=12),'schedule','',''),'recovery')
        self.assertEqual(b.phase_admission(policy,now,now-timedelta(minutes=10),'workflow_dispatch','rotation',str(slot-660000)),'native_fallback_not_due')
        self.assertEqual(b.phase_admission(policy,now,now-timedelta(minutes=12),'workflow_dispatch','rotation',str(slot-660000)),'recovery')
        self.assertEqual(b.phase_admission(p.POLICY,now,None,'workflow_dispatch','rotation',str(slot)),'phase_inactive')
        self.assertEqual(b.phase_admission(policy,now,None,'push','rotation',str(slot)),'invalid_phase_request')
        policy['phase_discovery']['stop_latched']=True
        self.assertEqual(b.phase_admission(policy,now,None,'schedule','',''),'phase_stop_latched')
        policy=active();policy['phase_discovery']['rolling_attempt_limits']=None
        with self.assertRaises(ValueError):p.validate(policy)
    def test_complete_journal_and_missing_metadata(self):
        older=row(1200,rid=98,aid=4);new=row(600)
        past=b.entry(older,dict(p.ATTEMPT_LIMITS))
        latest=marker(new,[past])
        records,coverage,last=b.journal([older,new],NOW,strict=True,load=lambda _:latest)
        self.assertEqual(len(records),2);self.assertEqual(last,latest)
        with self.assertRaises(ValueError):b.journal([new],NOW,strict=True,load=lambda _:latest)
        with self.assertRaises(ValueError):b.journal([older,new],NOW,strict=True,load=lambda _:marker(new))
        with self.assertRaises(ValueError):b.journal([older,new],NOW,strict=True,load=lambda _:marker(new,[past],coverage=before(1000)))
        records,coverage,last=b.journal([older,new],NOW,load=lambda _:marker(new))
        self.assertEqual(len(records),2);self.assertEqual(coverage,NOW);self.assertIsNone(last)
    def test_rolling_budget_and_failed_source_guard(self):
        policy=active()
        plan=dict(p.ATTEMPT_LIMITS)
        history=[b.entry(row(660),dict(p.ATTEMPT_LIMITS))]
        admitted=b.reserve(plan,history,NOW,policy,lambda _:before(650))
        self.assertEqual(admitted['cbp'],1);self.assertEqual(admitted['cbsa'],2)
        self.assertEqual(admitted['cbsa_hours'],0);self.assertEqual(admitted['ontario511_road_conditions'],0)
        # Failed and ambiguous attempts reserve their worst case. Independent source limits.
        policy['phase_discovery']['rolling_attempt_limits']['cbp']=1
        policy['phase_discovery']['rolling_attempt_limits']['cbsa']=3
        admitted=b.reserve(plan,history,NOW,policy,lambda _:before(650))
        self.assertEqual(admitted['cbp'],0);self.assertEqual(admitted['cbsa'],1);self.assertEqual(admitted['dwt'],1)
        unknown=b.reserve(plan,history,NOW,active(),lambda _:None)
        self.assertEqual(unknown['cbp'],0);self.assertEqual(unknown['cbsa'],0)
        # A reservation created 24h ago may contain requests less than 24h old.
        history=[b.entry(row(86400+1),dict(p.ATTEMPT_LIMITS))]
        policy['phase_discovery']['rolling_attempt_limits']['cbp']=1
        self.assertEqual(b.reserve(plan,history,NOW,policy,lambda _:None)['cbp'],0)
        history=[b.entry(row(86400+360),dict(p.ATTEMPT_LIMITS))]
        self.assertEqual(b.reserve(plan,history,NOW,policy,lambda _:None)['cbp'],1)
    def test_no_unreserved_provider_call_or_new_retrieval_clock(self):
        plan={k:0 for k in p.ATTEMPT_LIMITS}
        with patch.dict('os.environ',{'ONTARIO_511_API_KEY':'synthetic'}):
            with patch.object(f,'get_text',side_effect=AssertionError('provider must not be called')) as fetch:
                snap=f.collect(attempt_plan=plan)
                fetch.assert_not_called()
        self.assertTrue(snap['sources']['cbp']['policy_deferred'])
        self.assertNotIn('retrieved_at',snap['sources']['cbp'])
        self.assertEqual(snap['sources']['cbsa']['status'],'error')
        validate_snapshot.validate(snap)
        with patch.dict('os.environ',{'ONTARIO_511_API_KEY':''}):
            with patch.object(f,'get_text',side_effect=RuntimeError('synthetic failure')) as fetch:
                one={**plan,'cbsa':1}
                snap=f.collect(attempt_plan=one)
                self.assertEqual(fetch.call_count,1)
    def test_phase_stop_from_prior_exact_evidence(self):
        policy=active()
        # A recent synthetic trial avoids triggering the independent cadence gate.
        policy['phase_discovery']['trial_start']=(NOW-timedelta(minutes=20)).isoformat().replace('+00:00','Z')
        r=row(660);m=marker(r);m['trial_start']=policy['phase_discovery']['trial_start']
        m['phase_failure_streak']=0
        d={'attempt':1,'collection':{'run_id':'99','revision':'a'*40,'assembled_at':before(650).isoformat(),'sources':{
            k:{'request_count':1,'attempts':[{'outcome':'ok'}]} for k in p.ATTEMPT_LIMITS}},
           'publication':{'run_id':'99','revision':'a'*40,'snapshot_at':before(650).isoformat(),'verified':True}}
        meta={'total_count':1,'artifacts':[dict(r,name='nexus-diagnostics-99-1')]}
        def health():return b.prior_phase_health(m,lambda _:meta,lambda *args:d,lambda _:before(650),policy,NOW)
        self.assertEqual(health()['streak'],0)
        d['collection']['sources']['cbsa']['attempts'][0]['outcome']='rate_limited'
        self.assertEqual(health(),'stop_rate_limit')
        d['collection']['sources']['cbsa']['attempts'][0]['outcome']='ok'
        d['publication']['verified']=False
        m['phase_failure_streak']=1
        self.assertEqual(health(),'stop_publication')
        self.assertEqual(b.phase_result(0,0,0,active(),NOW),'stop_cadence')
        d['collection']['sources']['cbsa']['request_count']=3
        with self.assertRaises(ValueError):health()
