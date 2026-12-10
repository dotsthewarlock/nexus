> Historical pilot evidence; not the current continuation. See [root CHECKPOINT.md](../CHECKPOINT.md). No prior local validation instruction overrides hosted-only Labs guidance.

# NEXUS-PILOT v0.2 — v0.2.0-alpha.2

Disposition: **Integrated local candidate; fixture and staged-HTTP validation passed. Not production release-ready.** Supersedes alpha.1 as the continuation record. No remote writes, workflow dispatches, deployment, production data changes, new runtime dependencies, scheduler changes, Labs/Library modifications or migration. Existing local implementation authorization only.

## Identity and scope
- Nexus original commit `2898177440e6df2ca2a76fd5540cd2057b13e70b`; authoritative tree `106f79f9e371c02a06983cae78eadaf84efc8d8e` matches the entire locally imported archive tree (98 blobs), not just the Pages subset. Local branch `prototype/labs-refactor` has no remote. Local synthetic import commit differs from the original GitHub commit by metadata/history; the original tree is exact.
- Protected Labs `9e3d1c4a4a78b920d7e7767b8deffc8cf3f80755`, Library consulted `f940607d23d9a3499cf3886fae68030088aff7a9`. Follow canonical https://github.com/dotsthewarlock/labs-library/blob/main/workflow/STANDARD.md and https://github.com/dotsthewarlock/labs-library/blob/main/ADOPTION.md. Owner decisions G1–G5 retained. No assumption that staged M3 governance was promoted.
- Original `data/live.json` placeholder, all camera experiments, research archives, unrelated workflows/ops files and legacy/Classic paths preserved. Legacy HTML dependency revision updated for shared decision code; camera pages unmodified. Historical public snapshots are isolated in `pilot/evidence`, not live source data. Previous alpha.1 patch preserved as historical evidence, not current application instructions.

## N0–N5 disposition
| Stage | Outcome |
|---|---|
| N0 | Bounded discovery complete for pilot scope. Reused 100-run publication history, 13 health logs and nine original archives; five contiguous verified publications spanning 79.93 minutes. 72-hour target not met; ~216 snapshots would be required at 20-minute cadence and connector downloads are individual; defer more collection until it would change the policy decision. Source and competitor register reused and updated. No new access/rights clearance or independent wait feed. |
| N1 | Integrated typed observation model, CBP and CBSA adapters, duplicate selection, DWT DST/zero/directional normalization, first-seen tracking, safe schedule cache, prior snapshot validation, stronger output validation and sanitized collection errors. Existing `nexus-live-v2` remains public format. Typed schedules/advisories separate from waits; Ontario 511 camera metadata evaluation only. Source clocks distinguish acquisition from assembly. Shared source-evidence semantics in JS/Python with 13 cross-language fixtures; older view-specific presentation tiers and conservative recommendation limits retained. |
| N2 | Extracted `scripts/adapter_common.py`, `cbp_adapter.py`, `cbsa_adapter.py`, `observation_contract.py`; collector retains facade and orchestration, Ontario 511 stays existing module. `modules/observations.mjs` owns typed frontend read model and snapshot transport; `decision.js` owns shared temporal gates; dashboard retains cohesive controller/view functions. No gratuitous file splitting. Existing legacy/Classic compatibility and experiment files preserved. Future publication stage/verification includes the ES module; only local workflow asset/test commands changed, not triggers or scheduler. |
| N3 | Compact M3-inspired G1–G5 presentation preserved, explicit comparable coverage and undated closure wording, refresh focus recovery, contextual Classic camera handoff, targeted CSS override consolidation and dark-mode aging token. Inherited mobile and supplementary Chromium DOM tests passed. Actual origin and camera navigation blocked; no claim of full accessibility, real device or playback acceptance. |
| N4 | Historical replay re-run: 1,134 baseline/candidate kind/numeric comparisons, zero differences. Existing 20-minute threshold retained; five offline observation thresholds evaluated with retrieval/snapshot gates unchanged. No actual cadence experiment or scheduler change. |
| N5 | P4 adoption evidence recorded below. Local candidate and reproducible gates delivered; full ratification/production readiness withheld for real module transport/origin persistence and longer-term operational confidence. |

## Historical operational evidence (reused)
Source observation median at collection: CBP Regular 38.35m, CBSA General 39.32m, DWT CA 50.45m, DWT US 337.12m. Observation-to-first-seen CBP median 28.37m (tracked primary categories, n=36), CBSA median 20.30m (n=21); not upstream publication latency. Median assembly-to-public verification 30.4 seconds across five samples. Existing instrumentation in historical snapshots used assembly/start proxy; candidate now records actual retrieval/assembly clocks, not retroactively rewritten evidence.

Five consecutive verified-publication boundaries, four intervals, 79.93 minutes: time with >=2 comparable crossings under existing 20-minute policy CA General 1.36%, US Regular 1.36%, US NEXUS 0%. 60-minute observation-only simulation: 77.65%, 49.90%, 25.59%. Samples are limited and verification timestamps proxy public boundaries. No interpolation across unknown gaps, no inferred causal polling gain or accuracy improvement. Dominant observed constraint remains agency observation age + collection phase; no change to production threshold or scheduling. See `evidence/replay-results.json`, `publication-latency.json`, `parity-results.json`.

## Validation and reproducibility
See `evidence/integration-results.json` and `evidence/staged-transport.json` for actual environment/results. Original baseline 83 Python tests and 24 Node suites passed. Integrated candidate: 91 Python tests (83 inherited + 8 integrated), 5 additional pilot Python tests, 25 Node suites (24 inherited + 1 shared policy), 16 direct model assertions, 1,134 historical parity cases. All five Chromium DOM fixture suites (inherited primary mobile, legacy smoke, trust, camera diagnostics, pilot) passed. Screenshots reviewed at 320px large text and 390px dark mode; selected QA artifacts included. Test adapters updated for native imports and intended version/wording/retention semantics; functional assertions preserved. The actual collector CLI generated and validated a synthetic snapshot without live calls. All nine archives validated. Actual static staging block executed locally, all modified assets byte-verified, loopback HTTP bytes and JS module MIME verified. No workflow invoked. Browser navigation to staged loopback server explicitly blocked by `ERR_BLOCKED_BY_ADMINISTRATOR`; no override attempted. Native module loading in real origin and preference persistence remain unverified. Camera DOM tests use mock responses/inline fixtures; no live remote playback claim. Security review covered URL credential rejection, source metadata/errors, malformed source structures and safe rendering; no exhaustive dependency CVE scan or external provider rights audit. Runtime dependencies unchanged.

Run in a fresh extracted candidate root (Python 3.12/3.13, Node 22; browser checks require installed Playwright and Chromium):
```
python -m unittest discover -s tests -v
python -m unittest discover -s pilot/tests -p 'test_*.py' -v
# POSIX shell:
for f in tests/*.test.cjs; do node "$f" || exit 1; done
node pilot/tests/observations.test.mjs
node pilot/tests/parity.mjs
node pilot/replay.mjs
python tests/dashboard_mobile_qa.py
python tests/smoke_rc14.py
python tests/ui_trust_rc146.py
python tests/ui_camera_diagnostics.py
python pilot/tests/browser_smoke.py
python pilot/tests/staged_transport.py
```
The last script uses a temporary copy of candidate assets and historical fixture, existing workflow staging commands, a short-lived local HTTP server, and `/usr/bin/chromium`. It makes no external requests and stops the server. It reports a policy block as unverified, not pass. In an environment that allows actual local navigation, verify six wait cells, theme/sort persistence on reload, source age/focus and contextual camera link; separately verify real camera playback if ever authorizing a release. For manual local preview, in a disposable extracted copy only, copy `pilot/evidence/snapshot-47010410855.json` to `data/live.json`, run `python -m http.server 8000 --bind 127.0.0.1` and open http://127.0.0.1:8000/. Reports are historical and may expire. Restore the original placeholder by re-extracting the archive. Do not run the live collector or publish this preview.

## P4 selective adoption record
- `workflow.ai-first`: reference only, pinned Library baseline above; checkpoint, authority, proportional tests, evidence reuse and isolated rollback applied. No runtime import.
- `toolkit.validation`: reviewed as reference; retained the richer existing Python/Node/Chromium Nexus harness rather than add incompatible toolkit/profile/dependencies. Added focused module/contract checks and a local staged transport check. No claim of measured saved effort.
- `design.m3-foundation`: existing Nexus M3-inspired compact layout retained and selectively consolidated; did not import Decathlon-derived global layout rules. `ui.dom-primitives`, `storage.local-json`, `recipe.local-first`, starter: evaluated and omitted/reference-only because existing local controls and preference keys suffice. No upstream edits or runtime cross-repo dependency.
- Practical friction: initial direct Git download blocked; supplied immutable archive resolved source prerequisite. Native-module migration required updates to VM/inline browser test harness and staging/verification graph. Browser administrative navigation block remains. No additional dependency installation or new production connector. Potential reusable candidates: typed observation, source lifecycle and degraded-state patterns; no contribution without demonstrated second-consumer demand and separate authorization.

## Next gate and rollback
Local implementation is complete to the bounded fixture-tested candidate scope; unresolved actual browser transport and persistence are mandatory acceptance gaps, not passed gates. Real source connectivity/rights, longer contiguous operational record, live camera playback and device acceptance remain future evaluation/release boundaries. No production release authority. The next useful action is permitted-origin candidate acceptance; no repeat archive acquisition, repository audit or reimplementation. Rollback: discard local candidate/re-extract exact supplied baseline, no production rollback necessary. Preserve all protected checkpoints. Do not push, merge, deploy or run scheduled workflows from this archive.
