"""Mix requests must never escape the six source stems or silently overwrite them."""
import importlib.util
import sys
import unittest
import tempfile
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
SPEC = importlib.util.spec_from_file_location(
    "song_harbor_server", Path(__file__).resolve().parents[1] / "server.py"
)
assert SPEC and SPEC.loader
server = importlib.util.module_from_spec(SPEC)
# Register the dynamically imported module so Pydantic can resolve nested model annotations.
sys.modules[SPEC.name] = server
SPEC.loader.exec_module(server)
NAMES = ["a_(Vocals).wav", "a_(Drums).wav", "a_(Bass).wav",
         "a_(Guitar).wav", "a_(Piano).wav", "a_(Other).wav"]


class MixValidationTests(unittest.TestCase):
    def settings(self):
        return [server.StemMixSetting(filename=n, gain=1.0) for n in NAMES]

    def test_all_stems_at_unity(self):
        self.assertEqual([(n, 1.0) for n in NAMES],
                         server.validate_mix({"files": NAMES}, self.settings()))

    def test_solo_mute_and_gain(self):
        values = self.settings()
        values[0].solo = True
        values[1].solo = True
        values[1].mute = True
        values[0].gain = 0.35
        levels = dict(server.validate_mix({"files": NAMES}, values))
        self.assertEqual(0.35, levels[NAMES[0]])
        self.assertEqual(0, levels[NAMES[1]])
        self.assertEqual(0, levels[NAMES[2]])

    def test_duplicate_stems_rejected(self):
        values = self.settings()
        values[5].filename = values[0].filename
        with self.assertRaises(ValueError):
            server.validate_mix({"files": NAMES}, values)

    def test_other_file_rejected(self):
        values = self.settings()
        values[0].filename = "../../private.wav"
        with self.assertRaises(ValueError):
            server.validate_mix({"files": NAMES}, values)

    def test_ace_imported_project_routes_current_mix_without_full_song_original(self):
        ident = "abcdef123456"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "jobs" / ident
            (folder / "stems").mkdir(parents=True)
            names = NAMES[:2]
            for name in names:
                (folder / "stems" / name).write_bytes(b"unchanged")
            project = {"id": ident, "source_filename": names[0],
                       "imported_tracks": True, "files": names,
                       "stems": [{"filename": name, "gain": 1.0} for name in names]}
            body = server.AceCandidateRequest(
                from_section_id="a"*32, to_section_id="b"*32,
                model="acestep-v15-base", task_type="lego", instrument="strings", prompt="Cello",
                mix_stems=[server.StemMixSetting(filename=names[0], gain=0.4),
                           server.StemMixSetting(filename=names[1], gain=0.8, mute=True)])
            runtime = {"status": "connected", "ready": True, "loaded_model": "acestep-v15-base"}
            with patch.object(server, "DATA_ROOT", root), patch.object(server.projects, "read_project", return_value=project), \
                 patch.object(server, "require_local_origin"), patch.object(server.ace_adapter.AceClient, "discover", return_value=runtime), \
                 patch.object(server, "dependency_tool", return_value="ffmpeg"), \
                 patch.object(server.ace_candidates, "create_candidate", return_value={"candidate_id": "c"*32}) as create, \
                 patch.object(server.ace_candidates, "save_record"), patch.object(server.threading, "Thread"):
                self.assertEqual(server.list_ace_candidates(ident), {"candidates": []})
                server.prepare_ace_candidate(ident, body, None)
            self.assertIsNone(create.call_args.args[2])
            self.assertEqual(create.call_args.kwargs["backing_inputs"], [(folder/"stems"/names[0], 0.4, "stereo", 0.0)])
            self.assertEqual((folder/"stems"/names[0]).read_bytes(), b"unchanged")

    def test_gain_restricted_to_zero_through_two(self):
        with self.assertRaises(Exception):
            server.StemMixSetting(filename=NAMES[0], gain=-1)
        with self.assertRaises(Exception):
            server.StemMixSetting(filename=NAMES[0], gain=3)


if __name__ == "__main__":
    unittest.main()
