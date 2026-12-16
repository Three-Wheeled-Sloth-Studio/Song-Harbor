## 2026-12-16 release checkpoint

- User auditioned generated production mix and approved sound. Do not reopen arrangement or repeat stem-level cleanup.
- Remaining audio step: independent full-mix audio restoration and listening QA, then video.
- External tool selection and configuration belong outside Song Harbor. Research and processor-specific details are intentionally not tracked here.
- Download filename corrected to sanitized song title in 63fd014. Local QA of that small change pending.
- User authorized dev-to-main promotion. Check exact-head CI and use normal PR merge; no feature branches.
- Deferred: updater working indicator, full custom section title QA, initial import classification controls, legacy alias normalization, analysis improvements.

## 2026-12-16 QA and release continuation

- Dev update and current song reload clean; increased memory allowance persisted without prompting.
- Stem classification worked out of the box. Free-form section title editing deliberately not QA-tested.
- UX backlog: Install and Relaunch must show a working animation during update/install/relaunch and communicate failures; prevent repeated activation.
- Regenerated production draft no longer ducks vocals, and treats Vocals_2 as primary and Vocals as backing texture. These are legacy executable aliases, not display names. Verify the visible identity mapping before applying; do not reimport or automatically swap aliases. Existing rename workflow can migrate scripts, but defer alias normalization until safe and necessary.
- Production draft remains reverb-heavy; audition before further tuning. Prioritize the current track release, cleanup, mastering and video over expanding classification or analysis. Initial import classification UI and full section-title QA remain deferred.

# Song Harbor production-path handoff - 2026-12-15

## Current release decision (2026-12-15, afternoon)
User explicitly directs moving on to production, cleanup and video, rather than further analysis development. Clean relaunch and live unified review: all ten split stems, eleven sections and lyrics available; tempo generated 36 unverified observations, only three candidate windows (175.78 BPM with roughly half-time alternatives), zero accepted anchors, zero MIDI arrangements, no MOSS observation. Do not establish a tempo or meter from this. Defer scoring/harmony/MOSS/persistent SMU and tempo quality work until after release. Vocal listening correction: both singers remain combined; sparse Backing Vocals contains choral/echo effects including intentional distorted synth-like echo. Exact filename-to-role binding not explicitly confirmed. Do not treat Vocals and Vocals_2 as separate singers or assume canonical Vocals alias is the main vocal. Review any automatic vocal effects/ducking against actual aliases before applying. Next action: existing Production Planner draft, spatial movement with space around 80 and dynamics around 50; review before apply, preserve vocal roles and final chorus expansion, audition, recombined mix QC/master and video. No repeat restoration. No new code needed merely to advance this track.

## Resume here
Work on dev in Three-Wheeled-Sloth-Studio/Song-Harbor. No feature branches. Main is production and only receives explicitly approved promotions after QA. User wants to move the current Infra Choir track toward release, using vertical slices to automate the workflow. Do not restart completed cleanup or modify the accepted recordings without approval. Track name and local project ID have not been supplied in this thread; obtain from the active local project rather than guessing. The GitHub connector does not provide local audio or Windows workspace access.

## Verified checkpoint
- Production main: e09a1ecc17b0ea8d66112beb6d765ebff5886820, merged PR #9. Post-merge frontend, project and single-server smoke CI all passed.
- Dev implementation checkpoint: 97d10620a5859da5cb10a5e152133640b0c730a4, before this documentation-only handoff. Exact-SHA frontend, project and single-server smoke CI all passed.
- User imported 10 of 12 possible stems, roughly 41 MB each; increased decoded audition budget to 2 GiB and playback worked.
- All ten optimized stems initially failed WAV validation with format 65534; corrected extensible PCM reader recovered candidates without rerender. User confirmed optimization, acceptance and splitting complete.
- Recipe catalog import round-trip passed; it is NOT a runnable end-to-end recipe engine.
- User reports configuration persists after the machine-local decoded budget fix; exact individual Deshimmer Browse/Detect/probe checks and in-place same-window update behavior not separately confirmed. Do not claim these passed.

## Current track integrity gate: user accepted with exceptions
Compare accepted stems in Sound cleanup & forensics compares the latest accepted working WAV to its immediate preserved pre-cleanup WAV, verifies recorded hashes, rate/channels/frames, full-file RMS/peak/stereo correlation and sampled timing. User reported only two notable rows:

| Stem | Result | RMS delta dB | Max lag ms | Timing variation ms | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| Guitar | review | -2.938 | 0.00 | unavailable | Insufficient reliable timing windows; stereo correlation changed by more than 0.2 |
| Keyboard | review | -3.467 | 0.00 | 0.00 | RMS change exceeds 3 dB; stereo correlation changed by more than 0.2 |

User says both sound fine and are relatively sparse. Accept for this track, retain cleaned stems. No detected lag in measured windows is NOT proof of complete alignment; guitar timing evidence is incomplete. No threshold relaxation, normalization, additional restoration or reprocessing based on these warnings alone. No actual audio files inspected by remote assistant. Eight other stems had no notable results according to user; full raw report not supplied. Recombined mix QC remains open. Future: activity-aware timing windows, distinguish missing evidence from defects, persist explicit exception approvals with source hashes and analysis version; do not silently mark warning rows pass.

## P0 progress
First session-local evidence review committed on dev; see [implementation and QA](../../docs/unified-musical-review-2026-12-15.md). Open Production planner > Unified musical review > Analyze project. Harmony, persistent SMU, missing-stage orchestration and local validation remain outstanding.

## Next vertical slice (P0): unified musical analysis
Audit existing MOSS review/runtime, MIDI extraction/score, tempo and meter maps, harmony/section analysis, project context and production planner interfaces before implementing. Use active project, not external file picker. Reuse existing persisted results where valid; don't duplicate model runs. Identify which analysis is available, inferred, stale, missing or failed. Enrich with section boundaries, lyrics, author intent, parent stems and split routing; score stems where appropriate and missing, without replacing audio. Produce a coherent review of instrumentation, rhythm/tempo/meter, harmony, dynamics, vocal roles, arrangement and production opportunities with evidence/confidence and time/section references. Allow no arrangement change as a legitimate outcome. Do not auto-apply directions. Preserve authored text and approved automation. Show compact progress and blocking errors prominently. Validate on current track before proceeding.

Then:
1. Production plan: exploit L/R child channels while respecting current supported effects (gain/pan/EQ/reverb); audit script and render support before enabling others. Aim for spatial dynamics without unnecessary level changes or instrumentation. Preview, approve, apply, audition.
2. Master: use full section-aware shared-clock render, not legacy gain-only mix route. Measure recombined mix alignment, clipping/true peak, LUFS, dynamics, stereo/mono compatibility and export parity; level-match listening; manual final master approval.
3. Video preparation: approved master, lyrics/section context, narrative and consistent pencil + sparse watercolor references, Maestro Studio Frames window-by-window prompts (repeat style per window); avoid relying on unreliable Director mode. Approve video plan, generate video, TWS Video titles and optional upscale, thumbnail, YouTube copy/credits. Confirm soundtrack identity rather than assuming replacement needed.

## Deferred work (do not block this track unless necessary)
- Accept All, auto channel splitting, integrity gate persistence/cancel/progress and full recipe job orchestration; current track already accepted/split.
- Compact single-row shared progress: determinate outer ring plus activity spinner, completed/total, current stem/phase, stop icon; detail on demand.
- Recipe selector UX; no verbose duplicated UI.
- Updater same-window QA: supervisor restarts backend on existing port with fresh token and expected revision polling; first transition from old launcher may open a replacement. Failed rebuild recovery, project restoration, comprehensive worker guards remain open. Verify actual no-duplicate behavior next update.
- Deshimmer configuration UI: Browse/Detect/Verify & save, local config/deshimmer.json; explicit path before environment/discovery. Missing environment installation not implemented.
- Audio memory budget: runtime config/audio-budget.json, independent dev/main, 768 MiB default; 2 GiB selection persists, migration limited to available legacy origin. Future settings access even without playback error; chunked streaming still needed.
- Additional audible restoration research: inspect fingerprint-processing repository/successor and relevant source techniques for audible repair only, verify licenses and reproducibility; preserve provenance, do not optimize detection scores. Not a prerequisite for current track absent audible defect.
- Canonical studio-wide design standards: blocking errors at top outside scroll, disabled actions explain reason and recovery, local persistent preferences independent of transient browser origins, icon-first compact UI, no routine manual CLI. Repository-level docs exist; studio-wide canonical update remains to verify.

## Key references
- docs/production-checkpoint-2026-12-14.md (historical release checkpoint)
- docs/production-recipes-foundation.md
- docs/cleanup-comparative-integrity.md
- docs/deshimmer-component-settings.md
- docs/audio-budget-persistence.md
- docs/in-place-update.md
- refs/handoffs/moss-q4-review-to-contextual-production-2026-11-11.md
- refs/handoffs/dev-blackbox-gospel-production-planner-2026-11-16.md

## Engineering guardrails
Local-first, separate dev/main runtimes; no feature branches, no automatic main promotion. Keep docs current and verify exact-SHA CI; distinguish CI from local Windows/audio QA. User prefers in-repo changes and chat handoffs. No code changes in this documentation pass.
