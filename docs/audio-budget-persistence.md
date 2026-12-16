# Decoded audio budget persistence
The original browser localStorage preference was tied to the loopback origin, which changes across conventional launches. Store the selected budget in runtime config/audio-budget.json instead; load before audition decode. Migrate a valid legacy preference when available on the current origin and no server preference exists. Existing settings are not overwritten by migration. Default 768 MiB for unconfigured installs; user selection persists across projects and launches. Dev and production runtimes remain independent. Windows QA pending.

## 2026-12-15 QA
User reports configuration persists. Exact-SHA frontend/project/smoke CI passed on aae9859. No further budget changes required for this track.
