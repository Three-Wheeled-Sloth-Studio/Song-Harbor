import tempfile
import unittest
from pathlib import Path
import deshimmer_batch as batch

class BatchPersistenceTests(unittest.TestCase):
    def test_interrupted_batch_preserves_completed_items(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            song="123456abcdef"
            job={"status":"running","items":[{"status":"ready"},{"status":"running"}]}
            batch._save(root,song,job)
            result=batch.get(root,song)
            self.assertEqual(result["status"],"interrupted")
            self.assertEqual([i["status"] for i in result["items"]],["ready","pending"])
