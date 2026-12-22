"""GPU release: owned models only, active jobs protected."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi import Request, HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


def request(origin=""):
    return Request({"type": "http", "headers": [(b"origin", origin.encode())] if origin else []})


class GPUReleaseTests(unittest.TestCase):
    def setUp(self):
        self.ace = self.enterContext(patch.object(server, "ace_manager"))
        self.moss = self.enterContext(patch.object(server, "moss_runtime"))
        self.runtime = self.enterContext(patch.object(server, "runtime_status", return_value={"busy": False}))
        self.enterContext(patch.object(server, "ace_active_candidates", set()))
        self.q4 = self.enterContext(patch.object(server.moss_q4_experiment, "status", return_value={"state": "idle"}))
        self.ace.status.return_value = {"owned": True}
        self.ace.stop.return_value = {"owned": False, "runtime": {"status": "stopped_or_unavailable"}}
        self.moss.status.return_value = {"status": "ready"}
        self.moss.unload.return_value = {"status": "unloaded"}
        self.moss.has_managed_process.return_value = False

    def test_release_both(self):
        result = server.release_gpu_resources(request())
        self.assertTrue(result["project_unchanged"])
        self.assertEqual([x["status"] for x in result["outcomes"]], ["released", "released"])
        self.ace.stop.assert_called_once()
        self.moss.unload.assert_called_once()

    def test_external_services_not_stopped(self):
        self.ace.status.return_value = {"owned": False, "runtime": {"status": "connected"}}
        self.moss.status.return_value = {"status": "connected", "external": True}
        result = server.release_gpu_resources(request())
        self.assertEqual([x["status"] for x in result["outcomes"]], ["external", "external"])
        self.ace.stop.assert_not_called()
        self.moss.unload.assert_not_called()

    def test_active_processing_blocks_release(self):
        for target in ("audio", "ace", "q4"):
            with self.subTest(target=target):
                self.runtime.return_value = {"busy": target == "audio"}
                server.ace_active_candidates.clear()
                if target == "ace":
                    server.ace_active_candidates.add((Path("project"), "candidate"))
                self.q4.return_value = {"state": "running" if target == "q4" else "idle"}
                with self.assertRaises(HTTPException) as err:
                    server.release_gpu_resources(request())
                self.assertEqual(err.exception.status_code, 409)
        self.ace.stop.assert_not_called()
        self.moss.unload.assert_not_called()

    def test_partial_failure_reported(self):
        self.ace.stop.side_effect = RuntimeError("worker still running")
        result = server.release_gpu_resources(request())
        self.assertEqual([x["status"] for x in result["outcomes"]], ["error", "released"])

    def test_unresolved_owned_ace_blocks_cleanup(self):
        self.ace.status.return_value = {"owned": False, "cleanup_pending": True, "runtime": {"status": "connected"}}
        result = server.release_gpu_resources(request())
        self.assertEqual(result["outcomes"][0]["status"], "error")
        self.ace.stop.assert_not_called()

    def test_previous_moss_failure_without_process_is_idle(self):
        self.moss.status.return_value = {"status": "failed", "error": "old failure"}
        result = server.release_gpu_resources(request())
        self.assertEqual(result["outcomes"][1]["status"], "idle")
        self.moss.unload.assert_not_called()

    def test_foreign_origin_denied(self):
        with self.assertRaises(HTTPException) as err:
            server.release_gpu_resources(request("https://example.com"))
        self.assertEqual(err.exception.status_code, 403)
        self.ace.stop.assert_not_called()
        self.moss.unload.assert_not_called()


if __name__ == "__main__":
    unittest.main()
