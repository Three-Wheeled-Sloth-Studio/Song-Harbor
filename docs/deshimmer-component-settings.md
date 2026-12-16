# Deshimmer component reliability

Settings > Components > Deshimmer provides Browse, Detect, Verify & save. Explicit saved path takes precedence over environment variable and bounded discovery. Configuration is machine-local config/deshimmer.json, gitignored and separate from project data. Verification imports the external API before saving, failed verification leaves prior settings unchanged. Detection does not silently change a saved path. Batch submission checks executable availability before scheduling all stems. A located executable is not equivalent to verified API compatibility. Windows QA pending. Updater lifecycle, progress, Accept All and full orchestration remain separate.

## 2026-12-15 status
Exact-SHA frontend/project/smoke CI passed on 756501a. User reported configuration persistence in subsequent budget QA, but individual Deshimmer picker, probe and restart checks were not separately reported. Updater implementation now exists; see in-place-update.md.
