"""Exit endpoint safety: the desktop X may only stop its own local backend."""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi import Request,HTTPException
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server

TOKEN="x"*24

def req(origin=""):
    headers=[(b"origin",origin.encode())] if origin else []
    return Request({"type":"http","headers":headers})

class QuitSafetyTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(server, "runtime_shutting_down", server.threading.Event()))
        self.release = self.enterContext(patch.object(server, "_release_managed_gpu_resources", return_value={"outcomes": []}))

    def test_quit_schedules_only_current_instance(self):
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN}),\
             patch.object(server,"runtime_status",return_value={"busy":False}),\
             patch.object(server.threading,"Thread") as thread:
            result=server.close_song_harbor(server.QuitRequest(instance_token=TOKEN),req())
            self.assertEqual(result["status"],"closing")
            thread.return_value.start.assert_called_once()
            self.release.assert_called_once()
            self.assertTrue(server.runtime_shutting_down.is_set())
    def test_failed_cleanup_blocks_quit(self):
        self.release.return_value = {"outcomes":[{"name":"ACE-Step","status":"error","message":"still running"}]}
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN}),\
             patch.object(server,"runtime_status",return_value={"busy":False}),\
             patch.object(server.threading,"Thread") as thread:
            with self.assertRaises(HTTPException) as err:
                server.close_song_harbor(server.QuitRequest(instance_token=TOKEN),req())
            self.assertEqual(err.exception.status_code,409)
            self.assertFalse(server.runtime_shutting_down.is_set())
            thread.assert_not_called()

    def test_in_place_update_precedes_forced_exit(self):
        order=[]
        self.release.side_effect=lambda: order.append("release") or {"outcomes":[]}
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN,"SONG_HARBOR_INPLACE_UPDATE":"1"}),\
             patch.object(server,"runtime_status",return_value={"busy":False}),\
             patch.object(server.app_update,"git_info",return_value={"supported":True,"can_fast_forward":True,"latest":"123456789abc"}),\
             patch.object(server.app_update,"stop_after_response",side_effect=lambda **kw: order.append(kw["exit_code"])):
            result=server.restart_with_update(server.RestartRequest(instance_token=TOKEN),req())
            self.assertTrue(result["restarting"])
            self.assertEqual(order,["release",42])
            with self.assertRaises(HTTPException):
                server._guard_model_launch()

    def test_cleanup_failure_blocks_in_place_update(self):
        self.release.return_value={"outcomes":[{"name":"ACE-Step","status":"error","message":"still running"}]}
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN,"SONG_HARBOR_INPLACE_UPDATE":"1"}),\
             patch.object(server,"runtime_status",return_value={"busy":False}),\
             patch.object(server.app_update,"git_info",return_value={"supported":True,"can_fast_forward":True,"latest":"123456789abc"}),\
             patch.object(server.app_update,"stop_after_response") as stop:
            with self.assertRaises(HTTPException) as err:
                server.restart_with_update(server.RestartRequest(instance_token=TOKEN),req())
            self.assertEqual(err.exception.status_code,409)
            stop.assert_not_called()
            self.assertFalse(server.runtime_shutting_down.is_set())

    def test_runtime_busy_includes_detached_ace_and_install_jobs(self):
        with patch.object(server,"ace_active_candidates",{(Path("project"),"candidate")}):
            self.assertTrue(server.runtime_status()["busy"])
        for owner in (server.ace_installer, server.separation_preview, server.moss_setup_jobs, server.moss_q4_installer, server.wsl_model_install):
            with self.subTest(owner=owner), patch.object(owner,"active",return_value=True):
                self.assertTrue(server.runtime_status()["busy"])

    def test_rejects_foreign_instance(self):
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN}):
            with self.assertRaises(HTTPException) as err:
                server.close_song_harbor(server.QuitRequest(instance_token="y"*24),req())
            self.assertEqual(err.exception.status_code,403)
    def test_rejects_active_job(self):
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN}),\
             patch.object(server,"runtime_status",return_value={"busy":True}):
            with self.assertRaises(HTTPException) as err:
                server.close_song_harbor(server.QuitRequest(instance_token=TOKEN),req())
            self.assertEqual(err.exception.status_code,409)
    def test_rejects_foreign_origin(self):
        with patch.dict(os.environ,{"SONG_HARBOR_INSTANCE_TOKEN":TOKEN}):
            with self.assertRaises(HTTPException) as err:
                server.close_song_harbor(server.QuitRequest(instance_token=TOKEN),
                                          req("https://example.com"))
            self.assertEqual(err.exception.status_code,403)

if __name__=="__main__":
    unittest.main()
