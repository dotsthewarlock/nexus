"""Compare fresh normalized output to unchanged production Python contracts."""
import json, subprocess, sys
from datetime import datetime, timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from scripts import cbp_adapter, cbsa_adapter, observation_contract, ontario_511, validate_snapshot, observation_history
value=json.loads(subprocess.check_output(['node','collector-n1/tests/oracle.mjs'],cwd=ROOT,text=True))
raw=value['raws']; actual=value['normalized']; now=datetime.fromtimestamp(value['now']/1000,timezone.utc)
expected={'cbp':cbp_adapter.normalize_cbp(raw['cbp']),
          'cbsaHtml':cbsa_adapter.normalize_cbsa_html(raw['cbsaHtml']),
          'cbsaCsv':cbsa_adapter.normalize_cbsa_csv(raw['cbsaCsv']),
          'cbsa_hours':cbsa_adapter.normalize_cbsa_nexus_hours(raw['cbsa_hours']),
          'dwt':observation_contract.normalize_dwt(json.loads(raw['dwt']))}
for k,kind in [('ontario511','events'),('ontario511_construction','construction'),('ontario511_road_conditions','road_conditions'),('ontario511_alerts','alerts')]:
    expected[k]=ontario_511.normalize(raw[k],kind,now)
for k in expected:
    assert actual[k]==expected[k], (k,actual[k],expected[k])
snap=value['snapshot']; validate_snapshot.validate(snap,now)
tracker=snap['collection']['observation_tracker']; dwt=snap['collection']['dwt_observation_tracker']
observation_history.record_primary_observations(snap,None)
assert tracker==snap['collection']['observation_tracker'], 'primary tracker parity'
assert dwt==observation_contract.track_dwt(snap), 'DWT tracker parity'
print('PASS nine source-format oracle cases, v2 schema and observation tracker parity')
