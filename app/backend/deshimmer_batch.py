"""Persistent, sequential Deshimmer preparation jobs.

A batch is a snapshot of a recipe stage, not the full production recipe.
Completed candidates remain available after restart. Interrupted work requires
explicit resume; no automatic adoption of audio.
"""
import copy
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path
import deshimmer_stem_jobs as worker

_lock = threading.RLock()
_active = set()
_stop = set()
RUNNING = {"queued", "analyzing", "optimizing", "rendering"}

def _path(root, song):
    if not re.fullmatch(r"[a-f0-9]{12}", song):
        raise ValueError("Invalid project ID")
    return root / "jobs" / song / "production_jobs" / "deshimmer.json"

def _save(root, song, job):
    path = _path(root, song)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as f:
        json.dump(job, f, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temp, path)

def get(root, song):
    with _lock:
        path = _path(root, song)
        if not path.exists():
            return None
        job = json.loads(path.read_text(encoding="utf-8"))
        if job["status"] == "running" and song not in _active:
            job["status"] = "interrupted"
            for item in job["items"]:
                if item["status"] == "running":
                    item["status"] = "pending"
            _save(root, song, job)
        if job["status"] == "failed" and song not in _active:
            changed = False
            for item in job["items"]:
                state = item.get("job")
                if item["status"] != "failed" or not state or state.get("message") != "unknown format: 65534":
                    continue
                try:
                    worker.recover(root,song,state)
                    item.update(status="ready",job=worker.status(song,state["id"]),error=None)
                    changed = True
                except (ValueError,OSError,KeyError):
                    continue
            if changed:
                if all(i["status"] in ("ready","accepted") for i in job["items"]):
                    job["status"] = "complete"
                _save(root,song,job)
        return job

def active():
    with _lock:
        return bool(_active)

def start(root, song, files, resume=False):
    with _lock:
        if _active:
            raise RuntimeError("A batch is already running")
        old = get(root, song)
        if resume:
            if not old or old["status"] not in ("interrupted", "cancelled", "failed"):
                raise ValueError("No interrupted batch to resume")
            job = old
            if [i["filename"] for i in job["items"]] != list(files):
                raise ValueError("Project stems changed; start a new batch")
            for item in job["items"]:
                if item["status"] in ("failed", "cancelled", "running"):
                    item.update(status="pending", job=None, error=None)
        else:
            job = {"schema_version":1,"id":uuid.uuid4().hex,"status":"running",
                   "recipe_snapshot":{"schema_version":1,"capability":"deshimmer","approval":"manual"},
                   "items":[{"filename":f,"status":"pending","job":None} for f in files]}
        job["status"] = "running"
        _stop.discard(song)
        _save(root, song, job)
        _active.add(song)
        threading.Thread(target=_run,args=(root,song,job),daemon=True).start()
        return copy.deepcopy(job)

def _run(root, song, job):
    try:
        for item in job["items"]:
            with _lock:
                if song in _stop:
                    break
                if item["status"] != "pending":
                    continue
                item["status"] = "running"
                _save(root,song,job)
            try:
                state = worker.start(root,song,item["filename"])
                while True:
                    with _lock:
                        item["job"] = state
                        _save(root,song,job)
                        stopped = song in _stop
                    if state["status"] not in RUNNING:
                        break
                    if stopped:
                        worker.cancel(song,state["id"])
                    time.sleep(0.5)
                    state = worker.status(song,state["id"])
                with _lock:
                    item["status"] = state["status"]
                    if state["status"] == "failed":
                        item["error"] = state["message"]
            except Exception as exc:
                with _lock:
                    item.update(status="failed",error=str(exc))
            with _lock:
                _save(root,song,job)
        with _lock:
            job["status"] = ("cancelled" if song in _stop else
                             "failed" if any(i["status"]=="failed" for i in job["items"]) else "complete")
    finally:
        with _lock:
            _active.discard(song)
            _stop.discard(song)
            if job["status"] == "running":
                job["status"] = "interrupted"
            _save(root,song,job)

def cancel(root,song):
    with _lock:
        if song in _active:
            _stop.add(song)
        return get(root,song)
