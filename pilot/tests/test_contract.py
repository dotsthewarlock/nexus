import sys,unittest,json,pathlib,zipfile,glob
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from collector_contract import *
class Contract(unittest.TestCase):
 def test_dst(self):
  self.assertIsNone(operator_time('11/01/2026 01:30:00 AM'))
  self.assertIsNone(operator_time('03/08/2026 02:30:00 AM'))
  self.assertEqual(operator_time('12/02/2026 01:30:00 PM'),'2026-12-02T18:30:00Z')
 def test_duplicate(self):
  a={'Direction':'Detroit to Windsor','DetailsDate':'12/02/2026 01:30:00 PM','NexusLaneCount':0}
  b={**a,'DetailsDate':'12/02/2026 01:31:00 PM','NexusLaneCount':2}
  self.assertEqual(normalize_dwt([b,a])['ca']['lane_counts']['nexus'],2)
  self.assertEqual(normalize_dwt([a])['ca']['lane_counts']['nexus'],0)
  with self.assertRaises(ValueError): normalize_dwt([a,{**a,'NexusLaneCount':1}])
 def test_archive(self):
  for file in sorted((pathlib.Path(__file__).resolve().parents[1]/'evidence').glob('*.json')):
   if not file.name.startswith('snapshot-'): continue
   data=json.loads(file.read_text()); obs=list(adapt_snapshot(data)); self.assertEqual(len(obs),32)
   first=track_dwt(data); self.assertEqual(first,track_dwt(data,first)); data['sources']['dwt']['status']='error'; self.assertEqual(first,track_dwt(data,first))
   for o in obs:
    if o.status=='reported' and o.type=='inspection_wait': self.assertIs(type(o.value),int)
 def test_schedule_cache(self):
  now=datetime(2026,12,2,18,tzinfo=UTC); stamp='2026-12-02T17:00:00Z'
  data={'sources':{'cbsa_hours':{'status':'ok','retrieved_at':stamp,'last_success_at':stamp}},'supplemental':{'cbsa_nexus_hours':{'tunnel':{'groups':[]}}}}
  self.assertEqual(reusable_hours(data,now)['source']['retrieved_at'],stamp)
  data['sources']['cbsa_hours'].update(status='error',retained_previous=True)
  self.assertIsNone(reusable_hours(data,now))
  data['sources']['cbsa_hours']['status']='ok';self.assertIsNone(reusable_hours(data,now))
 def test_camera_metadata(self):
  cam={'Id':1,'Latitude':42.3,'Longitude':-83.1,'Direction':'Northbound','Views':[{'Id':2,'Url':'https://example.invalid/view','Status':'Enabled'},{'Id':3,'Url':'https://example.invalid/view?key=secret','Status':'Enabled'}]}
  out=camera_capabilities([cam,{**cam,'Latitude':43}]);self.assertEqual(len(out),1);self.assertEqual(len(out[0]['views']),1);self.assertIsNone(out[0]['observation_at']);self.assertFalse(out[0]['live_verified'])
if __name__=='__main__': unittest.main()
