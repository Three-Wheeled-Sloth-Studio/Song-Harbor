# In-place update lifecycle
The Windows launcher owns the backend and browser. A supervised backend exits with reserved code 42 on authorized update; the same launcher updates, rebuilds and restarts on its original loopback port with a fresh instance token. The existing frontend polls for the new instance and expected Git revision then refreshes. No additional browser is launched. Older launchers use the legacy path for the first transition. Save edits before updating; Deshimmer jobs block updates. A failed rebuild requires manual launcher recovery. Active project restoration, comprehensive worker guards and Windows integration QA remain open.

## 2026-12-15 status
Exact-SHA frontend/project/smoke and Windows launcher syntax CI passed on c3c9c97. User has not explicitly confirmed no duplicate window during the new updater path; keep Windows behavioral QA open. Syntax/smoke CI is not evidence of full update lifecycle coverage.

## 2026-12-22 GPU lifecycle

Authorized update and quit synchronously stop owned idle ACE and unload managed MOSS before scheduling backend exit. The reserved exit code uses `os._exit`, so shutdown events and atexit alone cannot protect workers. A failed verified cleanup blocks restart, reports the reason, and allows retry; owned model starts are gated once shutdown begins. Active ACE candidates and Q4 analysis block update and quit. External services are intentionally not terminated. Existing orphaned ACE processes from older builds must be stopped manually, and Windows GPU/endpoint checks remain required.

Active ACE downloads, specialist separation previews/downloads, MOSS setup/Q4 downloads and WSL installation also block relaunch rather than being interrupted. This covers the known detached model/install jobs; other unrelated external tools are not owned by Song Harbor.
