import tempfile
import unittest
from pathlib import Path
import audio_budget_settings as settings

class AudioBudgetTests(unittest.TestCase):
    def test_persistent_preference(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.assertEqual(settings.read(root),{"budget_mib":768,"configured":False})
            settings.save(root,2048)
            self.assertEqual(settings.read(root),{"budget_mib":2048,"configured":True})
            with self.assertRaises(ValueError): settings.save(root,999)
            self.assertEqual(settings.read(root)["budget_mib"],2048)
            settings.save(root,768)
            self.assertEqual(settings.read(root),{"budget_mib":768,"configured":True})
