"""Trusted synthetic-only phase experiment acceptance."""
import copy, json, unittest
from datetime import datetime, timedelta, timezone
from scripts import phase_experiment as p
START=datetime(2026,12,11,tzinfo=timezone.utc)
REV='a'*40
def records(days=7):
    result=[];prior=None
    for day in range(days):
        for offset in list(p.OFFSETS)+[x+720 for x in p.OFFSETS]:
            at=START+timedelta(days=day,minutes=offset,seconds=10)
            retrieved=at-timedelta(seconds=2);run=str(1000+len(result));sources={}
            for s in p.PRIMARY:
                advance=prior is not None and (offset%60<20 if s=='cbp' else len(result)%3==0)
                n=2 if s=='cbsa' else 1
                x={'state':'fetched','retrieved_at':p.stamp(retrieved),'request_count':n,'attempts':[{'outcome':'ok'}]*n,'observation_age_minutes':{'n':3,'min':1,'max':2},'timestamped_recent':3,'change':'advanced' if advance else 'unchanged'}
                if s!='dwt':x['inspection_coverage']={k:{'current':3,'comparable':True} for k in ('standard','nexus') if k!='nexus' or s=='cbp'}
                if prior:x['comparison']={'previous_successful_check_at':prior['collection']['sources'][s]['retrieved_at'],'matched':3,'advanced':int(advance),'regressed':0,'missing':0,'new':0}
                if s=='cbsa':x['retrieval_path']=[{'endpoint':'csv','transport':'ok','normalization':'invalid_payload','normalization_reason':'insufficient_structure'},{'endpoint':'html','transport':'ok','normalization':'ok'}]
                sources[s]=x
            c={'schema':'nexus-capture-diagnostics-v1','run_id':run,'revision':REV,'assembled_at':p.stamp(at),'previous_snapshot_at':prior['collection']['assembled_at'] if prior else None,'trigger':'schedule','sources':sources}
            pub={'schema':'nexus-publication-diagnostics-v1','run_id':run,'revision':REV,'snapshot_at':p.stamp(at),'checked_at':p.stamp(at+timedelta(seconds=5)),'verified':True}
            prior={'attempt':1,'collection':c,'publication':pub};result.append(prior)
    return result

class Experiment(unittest.TestCase):
    def test_schedule(self):
        o=p.OFFSETS;self.assertEqual(len(o),71);self.assertEqual(len(set(o)),71)
        self.assertEqual(set(x%60 for x in o),set(range(60)))
        gaps=[b-a for a,b in zip(o,o[1:]+(o[0]+720,))]
        self.assertEqual(gaps.count(11),10);self.assertEqual(gaps.count(10),61)
        expanded=[]
        for cron in p.cron_lines():
            m,h,*tail=cron.split();self.assertEqual(tail,['*','*','*'])
            expanded.extend(int(hour)*60+int(minute) for hour in h.split(',') for minute in m.split(','))
        self.assertEqual(sorted(expanded),list(o)+[x+720 for x in o]);self.assertEqual(len(expanded)*7,994)
    def test_models_frozen(self):
        rows=records();report=p.review(rows,START,REV)
        self.assertEqual(report['decision'],'HOLD')
        for s in p.PRIMARY:
            x=report['sources'][s];self.assertTrue(x['coverage_pass']);self.assertEqual(set(x['models']),set(p.MODELS))
            baseline=x['models']['M0'];self.assertEqual(baseline['skipped_requests'],0)
            for m in x['models'].values():
                self.assertEqual(m['requests']+m['skipped_requests'],baseline['requests']);self.assertIsNone(m['counterfactual_availability']);self.assertIsNone(m['counterfactual_detection_delay'])
        changed=copy.deepcopy(rows)
        for e in changed:
            if p.parse_time(e['collection']['assembled_at'])>=START+timedelta(days=5):
                e['collection']['sources']['cbp']['change']='unchanged';e['collection']['sources']['cbp']['comparison']['advanced']=0
        second=p.review(changed,START,REV)
        self.assertEqual(report['sources']['cbp']['model'],second['sources']['cbp']['model'])
        self.assertEqual(p.review(rows,START,REV,14)['sources']['cbp']['model'],report['sources']['cbp']['model'])
    def test_defects(self):
        rows=records()[:10];ops,_=p.opportunities(rows,'cbsa');self.assertEqual(len(ops),9);self.assertEqual(ops[0]['requests'],2)
        bad=copy.deepcopy(rows);bad[3]['collection']['sources']['cbsa']['state']='failed'
        bad[6]['collection']['sources']['cbsa']['observation_age_minutes']['min']=25
        ops,_=p.opportunities(bad,'cbsa');self.assertFalse(any(r['run'] in ('1003','1004','1006','1007') for r in ops))
        c=copy.deepcopy(rows);c[4]['collection']['previous_snapshot_at']=None
        self.assertFalse(any(r['run']=='1004' for r in p.opportunities(c,'cbp')[0]))
        c=copy.deepcopy(rows);c[4]['publication']['revision']='b'*40
        self.assertIsNone(next(r for r in p.opportunities(c,'cbp')[0] if r['run']=='1004')['utility'])
        with self.assertRaises(ValueError):p.review(rows+[rows[-1]],START,REV)
        rows[3]['collection']['revision']='b'*40
        with self.assertRaises(ValueError):p.review(rows,START,REV)
    def test_budget_and_stop(self):
        now=START;planned={s:1 for s in p.ALL};limits={s:144 for s in p.ALL};ledger={'complete':True,'through':p.stamp(now),'attempts':[]}
        def gate(**kw):return p.budget_gate(ledger,now,planned,limits,**kw)
        auth={'recovery_verified':True,'activation_authorized':True}
        self.assertEqual(gate(),'recovery_unverified');self.assertEqual(gate(recovery_verified=True),'activation_hold')
        self.assertEqual(gate(**auth),'eligible_for_separate_activation')
        self.assertEqual(gate(**auth,stop_latched=True),'stop_latched')
        ledger['complete']=False;self.assertEqual(gate(**auth),'unknown_history');ledger['complete']=True
        ledger['attempts']=[{'source':'cbp','at':p.stamp(now-timedelta(minutes=8)),'count':1}]
        self.assertEqual(gate(**auth),'guard_stop');ledger['attempts'][0]['rate_limited']=True;self.assertEqual(gate(**auth),'rate_limit_stop')
        ledger['attempts']=[{'source':'cbsa','at':p.stamp(now-timedelta(minutes=20+i*10)),'count':2} for i in range(72)]
        self.assertEqual(gate(**auth),'budget_stop')
        metrics=dict(provenance_ok=True,budget_ok=True,recovery_ok=True,guard_ok=True,collector_ok=True,rate_limit=False,missed_or_late=0,planned_opportunities=12,consecutive_failed_publications=0)
        self.assertEqual(p.stop_gate(metrics),'continue_shadow');metrics['missed_or_late']=3;self.assertEqual(p.stop_gate(metrics),'stop_cadence');metrics['rate_limit']=True;self.assertEqual(p.stop_gate(metrics),'stop_rate_limit')
if __name__=='__main__':unittest.main()
