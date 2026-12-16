import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import deshimmer_adapter as adapter

class DeshimmerConfigTests(unittest.TestCase):
    def test_verified_path_persisted_and_used(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            python=root/"python.exe";python.touch()
            with patch.object(adapter,"app_root",return_value=root), patch.object(adapter,"probe",return_value={"configured_python":str(python),"module":"test"}):
                adapter.save(str(python))
                self.assertEqual(adapter.resolve_python(),str(python))
                self.assertEqual(adapter.configured_python(),str(python))
                python.unlink()
                self.assertIsNone(adapter.status()["resolved_path"])
    def test_failed_probe_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            python=root/"python.exe";python.touch()
            with patch.object(adapter,"app_root",return_value=root), patch.object(adapter,"probe",side_effect=adapter.DeshimmerUnavailable("bad API")):
                with self.assertRaises(adapter.DeshimmerUnavailable): adapter.save(str(python))
                self.assertFalse(adapter.settings_file().exists())
