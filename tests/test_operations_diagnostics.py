from unittest import TestCase
from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path
import json
from scripts import operations_diagnostics as ops

class OperationsTests(TestCase):
    def test_allowlist_and_retention(self):
        with TemporaryDirectory() as tmp, patch.object(ops,'PATH',Path(tmp)/'ops.jsonl'):
            ops.emit('metadata','reservation_page_count_mismatch',page=2,reported_total=197,received_rows=96,secret='never persist',expected_snapshot_at='bad secret')
            result=json.loads(ops.PATH.read_text())
            self.assertEqual(result['received_rows'],96)
            self.assertNotIn('secret',result)
            self.assertNotIn('expected_snapshot_at',result)
            ops.emit('publication','snapshot_generation_mismatch',expected_snapshot_at='2026-12-13T19:00:00Z',observed_snapshot_at='2026-12-13T18:00:00Z',verified=False)
            result=json.loads(ops.PATH.read_text().splitlines()[-1])
            self.assertFalse(result['verified'])
            self.assertNotEqual(result['expected_snapshot_at'],result['observed_snapshot_at'])

    def test_actual_publication_mismatch_evidence(self):
        from scripts import verify_publication as v
        expected={'schema':'nexus-live-v2','generated_at':'2026-12-13T19:00:00Z'}
        observed=dict(expected,generated_at='2026-12-13T18:00:00Z')
        with TemporaryDirectory() as tmp, patch.object(ops,'PATH',Path(tmp)/'ops.jsonl'):
            result=v.verify(expected,b'html','https://example.test/live.json','https://example.test/','1',attempts=1,fetch=lambda _:json.dumps(observed).encode())
            self.assertFalse(result[0])
            record=json.loads(ops.PATH.read_text())
            self.assertEqual(record['reason'],'snapshot_generation_mismatch')
            self.assertEqual(record['expected_snapshot_at'],'2026-12-13T19:00:00+00:00')
            self.assertEqual(record['observed_snapshot_at'],'2026-12-13T18:00:00+00:00')
