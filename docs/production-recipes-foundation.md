# Production recipes - foundation (2026-12-14)

Approved hybrid catalog: repository-owned immutable built-ins plus local custom JSON imports. Library recipe dialog browses stages and imports/exports definitions. Runtime custom files live in data/production_recipes, never in source checkout. IDs and revisions are immutable; imported files cannot replace built-ins. JSON is declarative, strict and capability-allowlisted; no executable commands. Stage ordering is stored, not yet checked against execution dependencies.

The supplied TWS Stem Production v1 is a generic template for the 12-stem workflow, not a runnable job. Import selection is the initial creative checkpoint; approval of mastered audio and video direction are explicit manual stages. No processing, restoration, mastering or external app launch occurs from the catalog.

Next: versioned persistent job snapshots, adapter availability and dependency validation, resource locks, cancellation and retry; wire import and backend batch Deshimmer, common recording-integrity gates, split routing, full section-aware renderer, Maestro/TWS Video handoff. Research additional audible restoration separately; preserve provenance and use recording quality, not detector outcomes, as the acceptance target. Existing manual workflows remain unchanged. Local Windows and CI QA pending.

## Import round-trip correction
Identical definitions select their existing catalog entry. Modified built-ins import as custom copies; conflicting custom revisions allocate a new revision without overwriting existing files. The UI selects the returned catalog entry and reports the outcome. No manual JSON edits are required for normal import.

## 2026-12-15 continuation
User QA passed catalog import round-trip, persistent Deshimmer batch, extensible WAV recovery, individual adoption and split routing. Current track has also passed comparative integrity with two manually accepted exceptions. Next track-release priority is unified musical analysis, not recipe UI or bulk acceptance. Full runnable recipe orchestration remains unimplemented. See refs/handoffs/production-path-2026-12-15.md.
