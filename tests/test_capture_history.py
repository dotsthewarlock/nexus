import io,json,unittest,zipfile
from datetime import datetime,timedelta,timezone
from unittest.mock import patch
from scripts import capture_history as h
NOW=datetime(2026,12,3,12,tzinfo=timezone.utc)
def row(i=1, at=NOW):
    return {'schema':'nexus-capture-diagnostics-v1','run_id':str(i),'revision':'a'*40,'trigger':'schedule','assembled_at':h.stamp(at.isoformat()),'sources':{'cbp':{'state':'fetched','request_count':1,'attempts':[{'outcome':'ok','duration_ms':12,'secret':'PRIVATE'}],'raw':'PRIVATE','observation_age_minutes':{'n':1,'min':2,'max':3}}},'shadow':{'token':'PRIVATE'},'raw':'PRIVATE'}
def pub(c):
    return {'schema':'nexus-publication-diagnostics-v1','run_id':c['run_id'],'revision':c['revision'],'snapshot_at':c['assembled_at'],'checked_at':c['assembled_at'],'verified':True,'attempts':1,'assembly_to_verified_minutes':0,'secret':'PRIVATE'}
class History(unittest.TestCase):
    def test_projection_and_pairing(self):
        c=row(); e=h.entry(c,pub(c),1)
        self.assertNotIn(b'PRIVATE',h.encode(e)); self.assertTrue(e['publication']['verified'])
        p=pub(c);p['snapshot_at']='2026-12-03T11:00:00Z';self.assertIsNone(h.entry(c,p,1)['publication'])
        self.assertEqual(e['collection']['sources']['cbp']['request_count'],1)
    def test_merge_attempt_and_conflict(self):
        c=row(); a=h.entry(c,None,1); b=h.entry(c,pub(c),1); d=h.entry(c,None,2)
        rows,n=h.merge([a,b,d],NOW);self.assertEqual(len(rows),2);self.assertTrue(rows[0]['publication']['verified'])
        changed=row();changed['duration_ms']=42
        rows,n=h.merge([a,h.entry(changed,None,1),b,d],NOW);self.assertEqual(len(rows),1);self.assertEqual(n,1)
    def test_retention_and_caps(self):
        rows=[h.entry(row(i,NOW-timedelta(minutes=i)),None,1) for i in range(1,1600)]
        rows.append(h.entry(row(9000,NOW-timedelta(days=8)),None,1))
        raw=h.pack(rows,NOW,'ok',2);out=json.loads(raw)
        self.assertEqual(len(out['entries']),1536);self.assertLessEqual(len(raw),h.MAX)
        self.assertNotIn('9000',[e['collection']['run_id'] for e in out['entries']])
        with patch.object(h,'MAX',10000):
            raw=h.pack(rows,NOW,'ok',2);self.assertLessEqual(len(raw),10000);self.assertGreater(json.loads(raw)['truncated'],0)
    def test_zip(self):
        c=row();buf=io.BytesIO()
        with zipfile.ZipFile(buf,'w') as z:
            z.writestr('nexus-collection-diagnostics.json',h.encode(c));z.writestr('nexus-publication-diagnostics.json',h.encode(pub(c)))
        self.assertTrue(h.archive(buf.getvalue(),'1',1)['publication']['verified'])
        self.assertIsNone(h.archive(buf.getvalue(),'2',1))
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,'w') as z:z.writestr('../secret',b'PRIVATE')
        with self.assertRaises(ValueError):h.archive(buf.getvalue(),'1',1)
    def test_bounded_recovery_and_missing(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path
        with TemporaryDirectory() as t:
            p=Path(t)/'c';p.write_bytes(h.encode(row(9)))
            with patch.object(h,'public_read',side_effect=OSError),patch.object(h,'api',return_value=b'{"artifacts":[]}') as api:
                f=json.loads(h.build(NOW,'9',1,p));self.assertEqual(api.call_count,2);self.assertEqual(len(f['entries']),1);self.assertIsNone(f['entries'][0]['publication'])
            with patch.object(h,'public_read',return_value=h.encode(f)),patch.object(h,'api',side_effect=OSError):
                g=json.loads(h.build(NOW,'9',1,p));self.assertEqual(len(g['entries']),1);self.assertEqual(g['recovery'],'partial')

    def test_reason_allowlist_and_additive_recovery(self):
        c=row(); c['sources']['cbsa']={'state':'fetched','retrieval_path':[{'endpoint':'csv','transport':'ok','normalization':'invalid_payload','fallback_reason':'normalization_failure','duration_ms':4}]}
        old=h.entry(c,pub(c),1)
        c['sources']['cbsa']['retrieval_path'][0]['normalization_reason']='invalid_timestamp'
        rich=h.entry(c,None,1)
        for inputs in ([old,rich],[rich,old]):
            rows,n=h.merge(inputs,NOW)
            self.assertEqual(n,0); self.assertEqual(len(rows),1)
            self.assertTrue(rows[0]['publication']['verified'])
            self.assertEqual(rows[0]['collection']['sources']['cbsa']['retrieval_path'][0]['normalization_reason'],'invalid_timestamp')
        self.assertTrue(h.missing_reason(old)); self.assertFalse(h.missing_reason(rich))
        c['sources']['cbsa']['retrieval_path'][0]['normalization_reason']='duplicate_conflict'
        self.assertEqual(h.merge([rich,h.entry(c,None,1)],NOW)[1],1)
        c['sources']['cbsa']['retrieval_path'][0]['normalization_reason']='PRIVATE'
        self.assertNotIn(b'PRIVATE',h.encode(h.entry(c,None,1)))
        c['sources']['cbsa']['retrieval_path'][0].update(normalization='ok',normalization_reason='invalid_timestamp')
        self.assertNotIn(b'normalization_reason',h.encode(h.entry(c,None,1)))
    def test_archived_reason_exact_identity(self):
        c=row(); c['sources']['cbsa']={'state':'fetched','retrieval_path':[{'endpoint':'csv','transport':'ok','normalization':'invalid_payload','duration_ms':4,'fallback_reason':'normalization_failure'}]}
        old=h.entry(c,pub(c),1)
        c['sources']['cbsa']['retrieval_path'][0]['normalization_reason']='mixed_rejections'
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,'w') as z:z.writestr('nexus-collection-diagnostics.json',h.encode(c))
        recovered=h.archive(buf.getvalue(),'1',1)
        self.assertEqual(h.merge([old,recovered],NOW)[0][0]['collection']['sources']['cbsa']['retrieval_path'][0]['normalization_reason'],'mixed_rejections')
        self.assertEqual(len(h.merge([old,h.archive(buf.getvalue(),'1',2)],NOW)[0]),2)
        self.assertIsNone(h.archive(buf.getvalue(),'2',1))
