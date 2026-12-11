# Nexus — authoritative continuation

**Current disposition: E2 accepted; G8 HOLD.** This is the sole living operational checkpoint, maintained on [checkpoint-e2-closeout](https://github.com/dotsthewarlock/nexus/blob/checkpoint-e2-closeout/CHECKPOINT.md), outside production main. Verify actual refs and evidence before acting. Production-main CHECKPOINT.md and historical records are snapshots, not competing current-state authority. No deployment, collection, rollback or activation is authorized by this document.

## 1. Objectives and current identities

P0: reliable 11-minute phase-diverse collection to support trustworthy border evidence. P1: AI-first consolidation in service of P0 (implemented and accepted). Preserve the three-crossing commuter product, independent source clocks, existing provider and privacy safeguards, compatibility routes and analytical revision boundaries.

| Component | Accepted identity / evidence |
| --- | --- |
| Production collector main | [6146729102be310765631ee36d7f0f2d043690fa](https://github.com/dotsthewarlock/nexus/commit/6146729102be310765631ee36d7f0f2d043690fa), test/checkpoint-only successor |
| E2 original production | [08572e549a5aab2d40948bed0c9b42c76c6bfd14](https://github.com/dotsthewarlock/nexus/commit/08572e549a5aab2d40948bed0c9b42c76c6bfd14), promoted 2026-12-11T03:41:35Z from fcaac36560b7e38744b16c91e89a6e9d61248be0; [hosted acceptance 48615685008](https://github.com/dotsthewarlock/nexus/actions/runs/48615685008) |
| Worker | v10 e8862a4f-97e8-4f8c-86ce-c61236631370, 100% deployment 03:41:41Z; one-minute cron configured 03:41:42Z, matching code/policy; natural operation subsequently verified |
| Capture Lab | [v0.6.4](https://dotsthewarlock.github.io/labs/nexus-capture-lab/), exact Labs main 01a30399ac68e8130b45d5b80ada668723f80695; E2 default verified in fresh hosted session; E3 disabled/planned |
| Policy | [policy.json at accepted main](https://github.com/dotsthewarlock/nexus/blob/6146729102be310765631ee36d7f0f2d043690fa/policy.json), phase inactive; limits and trial/ledger clocks null |
| Research | 69185888a6900ed18145985ddbb2d1e20a53ca77 is prior phase research evidence, not active policy |

## 2. Accepted E2 evidence (reuse; not new measurements)

- First qualifying natural recovery run [48709013199](https://github.com/dotsthewarlock/nexus/actions/runs/48709013199): Worker v10 one-minute natural checks/recovery dispatch verified at 03:52:23Z; exact collection command 2026-12-11T03:52:31.835Z; reservation 16485083183 finalized before collection and visible 03:52:32.092Z; schema and public JSON/HTML/assets match 03:53:00.396Z; public history match 03:53:00.530Z, SHA-256 e0f0a2c9d0ed965d0038596beb439ff7b34ca07a852cb121b85b4f2825e2d70a.
- Test/checkpoint-only successor 6146729: [hosted 48708734570](https://github.com/dotsthewarlock/nexus/actions/runs/48708734570) and [production regression 48719524200](https://github.com/dotsthewarlock/nexus/actions/runs/48719524200) passed; [push publisher 48719523962](https://github.com/dotsthewarlock/nexus/actions/runs/48719523962) skipped as intended. Explicit E2 alias effective 2026-12-11T05:17:12Z, not retrospective. Keep revision-specific analytics; do not infer epoch membership merely from deployment.
- First natural alias run [48720044099](https://github.com/dotsthewarlock/nexus/actions/runs/48720044099): Worker v10 scheduled recovery at 05:21:21.970Z after two inspections; exact checkout 6146729; reservation 16490420497 visible 05:21:34.407Z; assembly 05:21:36Z; public files/assets match 05:22:08.520Z, history match 05:22:08.973Z, SHA-256 e9580529aa247eb92176b2423bde208bf4db0da4be56c9bef5811cfb19e21512. Ten successful alias publisher runs observed through [48735231339](https://github.com/dotsthewarlock/nexus/actions/runs/48735231339). Ordinary recovery cadence is not experimental rotation.
- Capture Lab [acceptance 48719751298](https://github.com/dotsthewarlock/labs/actions/runs/48719751298) and [Pages 48719840418](https://github.com/dotsthewarlock/labs/actions/runs/48719840418) succeeded on exact 01a3039. Analytical and actual-origin Chromium checks covered E2 boundary/alias, E0/E1/unknown separation, E3 planned, archive/export, responsive light/dark 200% and session-only operation. Synthetic artifact 16489529015 screenshots generated, not independently visually inspected. Fresh Cloudflare hosted readback restricted to public static origin on Dec 11 confirmed v0.6.4, E2 default, 18 selected captures, 16 linked/1 unlinked intervals, 361 loaded captures, zero duplicates/conflicts/rejections, E3 disabled. Existing owner tab showing E1 was not reproduced as a fresh-load failure. [Epoch manifest](https://github.com/dotsthewarlock/labs/blob/01a30399ac68e8130b45d5b80ada668723f80695/nexus-capture-lab/epochs.mjs) governs analytical assignment. Capture Lab never dispatches or polls providers.

Earlier regression parser failure 48707686169, compatibility pass 48707992307 and transient cron propagation observations are closed historical evidence, not pending instructions. Full immutable record: [E2 residual acceptance, 0ee7c59](https://github.com/dotsthewarlock/nexus/blob/0ee7c59fbba09f3af1a91534c2c2c8b71624dba0/CHECKPOINT.md); [initial E2 closeout, 42dcd3b](https://github.com/dotsthewarlock/nexus/blob/42dcd3b17862a93915cf92d1d1f6dfc19674246c/CHECKPOINT.md).

## 3. Operating contract and safeguards

Ordinary operation: native 10-minute schedule plus overdue backup, one-minute Worker checks, minimum 6 minutes from actual prior collection completion, overdue at 12-minute snapshot age. No fixed recovery slots. Phase mode (inactive) uses absolute UTC epoch-minute modulo 11, yielding all 60 minute residues over 60 slots; Worker becomes primary and native/push/manual become overdue-only recovery. Stale phase requests become overdue recovery only. Two independent history inspections preserve active/stranded-run safety. No catch-up burst, no guaranteed provider freshness or publication SLA.

Serialized publisher alone admits and reserves maximum prospective logical requests per source (including bounded HTML/CSV fallback) before access. Cumulative rolling plan, measured coverage start, two-day artifact retention, one prior ZIP read, bidirectional metadata reconciliation, conservative 24h+6m horizon. Charge failed/skipped/ambiguous/unused reservations conservatively. In phase mode source guards use last possible completion (bounded execution envelope for unknown outcomes), independently defer exhausted sources; retain cache/freshness semantics and do not advance retrieval timestamps for deferred requests. CBSA rate limit does not trigger fallback. No phase credit for cached data. Stop on missing exact evidence, rate limit, two failed publications or >20% late/missed cadence; no reservation can erase stop evidence. At trial end rotation ceases; overdue recovery remains subject to caps and outcome gates. Seven-day trial, day-five research freeze; 14-day extension requires separate approval. No probes, out-of-band provider calls, legacy revision reruns, new infrastructure or intentional collection shutdown.

## 4. Recovery — prepared, not executed

| Recovery identity | Exact value |
| --- | --- |
| Expected collector main | 6146729102be310765631ee36d7f0f2d043690fa |
| Guarded rollback | [rollback-e2-consolidation](https://github.com/dotsthewarlock/nexus/tree/rollback-e2-consolidation) -> [e37355d0ae355e1fbd2269a4f21a301e70683647](https://github.com/dotsthewarlock/nexus/commit/e37355d0ae355e1fbd2269a4f21a301e70683647) |
| Exact rollback tree | 5e0b498626bc8cdf919964b65f19bdd59a3f48af |
| Original immutable rollback | [rollback-ai-first-phase-2026-12-10](https://github.com/dotsthewarlock/nexus/tree/rollback-ai-first-phase-2026-12-10) -> 655e72f3b5cf6263da1034eb893e4b2bd624d3cf, same tree; old parent 08572e5, not executable unchanged against 6146729 |
| Worker rollback | v9 a872584e-d959-4f4a-b0c5-1ebce622f42d, prior cron */3 * * * * |
| Dashboard rollback | 7f4483fc62cb24280a535c2023f026cf5d282fed, child of Labs release, exact v0.6.3 tree eaa9293e3fe623106662c08a5cca8d6fbb71f85b |

Re-anchored collector rollback has sole parent 6146729 and exact commit message 'Rollback Nexus AI-first consolidation', matching the restored publisher's main-push suppression. Future separately authorized rollback: recheck exact head/Worker and refs, drain active jobs, prohibit legacy reruns, use expected_sha=6146729102be310765631ee36d7f0f2d043690fa and target=e37355d0ae355e1fbd2269a4f21a301e70683647 (fast-forward; no force needed), coordinate Worker v9 and prior cron, verify deployment readback and natural publication. Do not execute if any identity changed until guard is reconciled. Rollback production behavior has not been exercised. Dashboard release enforcement is procedural, not claimed server-enforced.

## 5. Remaining roadmap / G8

| Milestone | Disposition |
| --- | --- |
| P1 consolidation and E2 operational acceptance | Accepted |
| Checkpoint consolidation / rollback anchoring | Documentation-only scope; verify branch identities and diff |
| Rolling reservation journal | Accumulate under ordinary operation |
| Per-source ceilings and source terms | Not approved / verify before activation |
| G8 phase activation | HOLD; separate exact scope authority required |
| Seven-day E3 trial and empirical evaluation | Planned, not active |

Last verified inventory observation (not current telemetry): first reservation 2026-12-11T03:52:31Z, latest observed 16496695405 created 07:18:45Z; span 3h26m14s, not proof of continuous complete coverage. Earliest possible 24h+6m maturity 2026-12-12T03:58:31Z, not guaranteed. Before G8 verify continuous complete rolling journal, permissions, retention, exact attempt provenance and stop evidence; no missing metadata treated as zero. Historical bridge requires separately reviewed evidence. Approve exact ceilings per source bounded by min(ceil(1440/target)+1,ceil(1440/source guard)+1)*max logical attempts per collection; engineering envelope, not official agency quota. Transport redirects/out-of-band calls not represented in logical counts. Verify source terms and eliminate old-revision/manual reruns/out-of-band probe paths. Serialized Actions/repo trust boundary, not independent distributed atomicity; live API consistency and stop behavior remain unverified for active phase.

Next action after journal maturity: read-only readiness assessment of exact coverage, source terms/caps and stop evidence; then separate scoped activation authorization. For cutover verify exact main/Worker identity, expected-head candidate and no-collection push marker, drain old jobs, match repo and Worker policy bytes and one-minute cron, read back exact versions, verify natural publication. Never deploy phase-active config without G8 authority. Ordinary collection may continue warming journal.

## 6. Durable document precedence and deferred corrections

Governance: [Labs Library STANDARD.md](https://github.com/dotsthewarlock/labs-library/blob/main/workflow/STANDARD.md), GPT-INSTRUCTIONS.md and release checklist govern workflow; owner controls scope and publication. Labs Core/Library and shared canonical resources read-only by default. [Nexus AGENTS.md](https://github.com/dotsthewarlock/nexus/blob/6146729102be310765631ee36d7f0f2d043690fa/AGENTS.md) is the stable local development/module contract; policy.json executable policy; DECISIONS_AND_BACKLOG.md preserves owner domain decisions (historical timing superseded). Historical pilot, incident records, release notes and prior checkpoints remain intact. No retrospective policy changes, independent local validation or owner QA; reuse applicable hosted synthetic evidence and mandatory gates.

The default-branch README/AGENTS links still resolve to the older main checkpoint. This is a known discoverability limitation, not another active source. At the next independently authorized production revision, minimally (a) point README, AGENTS and relevant active historical supersession links directly to the stable checkpoint-branch URL above, (b) identify deployed policy vs future candidate accurately, (c) label main CHECKPOINT.md as a release snapshot pointing to living checkpoint, not a competing continuation. Preserve immutable historic content and accepted decisions. Do not merge the checkpoint branch or create a docs-only main release merely for these links: main push can trigger collection, and changing collector revision needs explicit evidence-based alias/epoch handling. Reconcile the current checkpoint and exact runtime before any future release. Capture Lab ARCHIVE.md and epochs.mjs remain sufficient; any later application documentation update requires separate scope authority. No Labs or Library modification in this milestone.
