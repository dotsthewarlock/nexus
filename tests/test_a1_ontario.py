import json
import unittest
from datetime import datetime, timezone
from scripts import ontario_511 as o


class TestA1(unittest.TestCase):
    now = datetime(2026,12,3,tzinfo=timezone.utc)

    def event(self, **kwargs):
        n=int(self.now.timestamp())
        return dict(ID=1, RoadwayName='Huron Church Road', Latitude=42.29,
                    Longitude=-83.06, StartDate=n-600, PlannedEndDate=n+3600,
                    LastUpdated=n-60, DirectionOfTravel='Northbound', **kwargs)

    def norm(self, rows):
        return o.normalize(json.dumps(rows), 'events', self.now)

    def test_segment_not_bbox(self):
        self.assertFalse(o._segment_hits((0,0),(2,2),(0,0.5,1.5,2)))
        self.assertTrue(o._segment_hits((0,0),(2,2),(0.5,1.5,0.5,1.5)))

    def test_rank_before_cap(self):
        rows=[dict(self.event(),ID=i) for i in range(1,71)]
        rows.append(dict(self.event(),ID=999,IsFullClosure=True))
        a=self.norm(rows)
        self.assertEqual(len(a),60)
        self.assertEqual(a[0]['id'],'999')
        self.assertEqual(a,self.norm(list(reversed(rows))))

    def test_dedup_and_direction(self):
        a=self.event(); b=dict(a,Description='new',LastUpdated=int(self.now.timestamp()))
        self.assertEqual(len(self.norm([a,b])),1)
        self.assertEqual(self.norm([a,b])[0]['description'],'new')
        self.assertEqual(len(self.norm([a,dict(b,DirectionOfTravel='Southbound')])),2)

    def test_schedule_allowlist(self):
        a=self.event(Comment='Detailed closure information is as follows: All days: 23:59-05:00')
        self.assertEqual(self.norm([a])[0]['schedule'],dict(kind='daily_local',start_minute=1439,end_minute=300))
        a['RecurrenceSchedules']='unverified'; self.assertEqual(self.norm([a])[0]['schedule']['kind'],'unresolved')
        self.assertEqual(self.norm([a])[0]['relevance'],'regional')
        self.assertNotIn('Comment',self.norm([a])[0])

    def test_geometry_missing_and_outside(self):
        a=self.event()
        self.assertEqual(self.norm([dict(a, Latitude=44.0)]),[])
        self.assertEqual(self.norm([dict(a, Latitude=None, Longitude=None, EncodedPolyline='???')]),[])
        self.assertEqual(self.norm([a])[0]['relevance'],'regional')

    def test_validator_accepts_old_and_new(self):
        from scripts import validate_snapshot as v
        from scripts import fetch_live as f
        d=f.empty_snapshot()
        d['generated_at']=self.now.isoformat()
        d['sources']['cbp']={'status':'error','retrieved_at':self.now.isoformat()}
        d['sources']['cbsa']={'status':'error','retrieved_at':self.now.isoformat()}
        old=self.norm([self.event()])[0]
        for k in ('relevance','schedule','source_id','organization','link_id'):
            old.pop(k)
        d['supplemental']['ontario511_events']=[old]
        v.validate(d,self.now)
        d['supplemental']['ontario511_events']=self.norm([self.event()])
        v.validate(d,self.now)
        d['supplemental']['ontario511_events'][0]['schedule']={'kind':'daily_local','start_minute':1440,'end_minute':1}
        with self.assertRaises(ValueError): v.validate(d,self.now)
