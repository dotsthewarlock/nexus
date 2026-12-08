# Nexus publication watchdog — incident remediation candidate (December 8, 2026)

**Isolated candidate; no deployment authorization.** Production repository remains `71192058f3264fec41a927af5f426c381b1ea744`; active Worker version `ee86faff-a388-496f-831c-b7cffe411ed4`, 100% of traffic, deployment `9fba3ede-4376-4f8b-ae6f-103452cb39d9`. Existing encrypted token binding name `GITHUB_ACTIONS_TOKEN`; never expose value. Cron enabled November 20: `8,18,28,38,48,58 * * * *` UTC. November 19 dormant state below is historical only.

## Incident and correction
Run [1449](https://github.com/dotsthewarlock/nexus/actions/runs/47899952836) attempt 1 remains queued unchanged since 2026-12-07 19:18:09 UTC, with zero jobs. Normal and force cancellation failed (operator reported HTTP 409). Cloudflare logs show dispatch accepted at 19:18 UTC, then persistent active/recent suppression from 19:28 onward. Subsequent native runs succeeded; manual run [1452](https://github.com/dotsthewarlock/nexus/actions/runs/48123439369) succeeded December 8 at 17:53 UTC, including verified Pages deployment. No collector or publication change warranted.

- S1/S2: temporary exception for exactly run 47899952836, attempt 1, main, workflow ID 422950649, original commit and unchanged creation/update timestamps, queued with no conclusion, zero attempt-specific jobs, subsequent successful run evidence, independent direct identity read. Unrelated older queued runs are diagnosed but never bypassed. Incomplete, inconsistent or unknown history/status blocks recovery.
- S3: retain 12-minute snapshot and 8-minute recent-completion protections; minimum 20-minute start interval based on observed run history; fixed eligible recovery slots :18/:38/:58 UTC, <=90s late, no repeated dispatch within an invocation, local isolate serialization/cooldown, second inspection before POST. Existing 10-minute cron unchanged. Reads only Pages and GitHub; no extra provider requests are made by the watchdog. Snapshot/API failures fail closed.
- S4: structured reason codes, snapshot age, safe run ID/queue age where applicable, bounded status codes. Monitor repeated suppression or unconfirmed dispatch in existing persisted Worker logs. No raw payloads, URLs, headers, credentials or exception text in logs. No new monitoring infrastructure or public endpoint.
- S5: exception expires **December 10 at 00:00 EST (05:00 UTC)** (conservative start of assessment day) and becomes ineligible on any identity/state change. If terminal, normal eligibility may resume; if still stranded after expiry, fail closed and reassess. Retire exception code after incident resolution. No auto-cancel, delete or permanent allowlist.
- S6: dedicated branch-only hosted Node fixtures; no provider probes or live dispatches; preserve production workflows, collector, Pages, freshness policy and source contracts. Exact candidate and rollback must be reviewed before release.

## Residual risks — release gate
This is a temporary availability workaround, not guaranteed exactly-once collection or a permanent solution to future GitHub queue corruption. GitHub concurrency serializes publishers but is not a deduplication contract. Existing stateless Worker cannot persist a reservation across isolates or fence an old workflow; duplicate delivery, a temporarily invisible/ambiguous POST, or a native/manual publisher racing the last inspection could cause an extra sequential collection. The original queued run could start after its last check. The 20-minute slots bound planned watchdog dispatch frequency, not total provider calls from all triggers. Strict cooldown and slot timing may skip a slot (40-minute gap or longer). No new persistent coordinator is authorized. G2/G3 production guarantees remain unproven; explicit risk acceptance or separately authorized coordination design is required before deployment. An unsuccessful/unknown response is never retried in the same invocation. A new isolate cannot know a preceding invisible POST. No claims of restored service until operational acceptance.

## Release and rollback
Read back main and the active Worker, cron, binding names and incident evidence; require exact candidate synthetic CI success and explicit deployment/risk authority. Source promotion to main is separately controlled because existing main push triggers can collect; do not open a PR or push main under preparation authority. Worker rollback target is exact version `ee86faff-a388-496f-831c-b7cffe411ed4`; verify availability and preserve cron and secret bindings. Rollback restores known suppression defect, not reliable collection. No automatic rollback or deployment during preparation. Review 24–48h publication cadence and provider request counts at December 10 assessment; no repeated live recovery dispatches during preparation.

---

## Historical M2c proposal (November 19, 2026; superseded operational state and policy)

# M2c proposal — independent Nexus publication watchdog

**Status:** Selected for deployment (owner approval). **Worker uploaded to Cloudflare on November 19, 2026 (EST); cron remains DISABLED and no GitHub dispatch secret is configured.** This is deployed code, not an active recovery scheduler.  
**Verified:** November 19, 2026.  
**Current architecture:** Python collector, GitHub Actions, GitHub Pages; retain all.

## Evidence and scope

Existing GitHub publishing cron targets every 10 minutes at 3,13,23,33,43,53 UTC but [M2 issue #19](https://github.com/dotsthewarlock/nexus/issues/19) documents multi-hour gaps and a stable-window audit with four expected slots and zero schedule-triggered starts. Agency requests have succeeded during actual runs. A recent fetch does not prove a recent agency observation.

**Candidate:** One separate Cloudflare Worker with a Cron Trigger. It checks published Nexus snapshot age and, only when publication is overdue and GitHub is not already publishing, requests the existing workflow_dispatch event. This does not move the site, collector, credentials or data.

## Designed trigger

1. Cloudflare cron: **8,18,28,38,48,58 * * * *** (UTC), five minutes after GitHub's native schedule.
2. Fetch the publicly served Pages data/live.json with a cache-busting query. A valid nexus-live-v2 snapshot generated within **12 minutes** stops further action.
3. Otherwise fetch the existing GitHub publishing workflow run history. If a run is queued, waiting, in progress, or began within **8 minutes**, skip to avoid duplicate jobs.
4. If no suitable run exists, POST the JSON body {"ref":"main"} to the existing GitHub publishing workflow dispatch API.
5. Record success or failure in Cloudflare cron execution history, without logging credentials.

The thresholds are **provisional operational heuristics**, not official agency SLAs. Cloudflare cron is also best-effort, not guaranteed. A stale/publicly unreachable snapshot can trigger recovery, but no scheduler can force fresh underlying CBP/CBSA observations.

## Secret and security

**One owner action remains before activation.** Create a GitHub fine-grained personal access token restricted to **dotsthewarlock/nexus only**, with repository **Actions: Read and write** permission. This permission is required by the [official workflow dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event). Prefer an expiration and rotation plan.

Store the token as Cloudflare Worker **encrypted secret GITHUB_ACTIONS_TOKEN**. Never put its value into chat, repository source, logs, Pages assets, public JSON or a URL. The Worker has **no public dispatch endpoint**; all incoming HTTP requests get a 404.

The Cloudflare account already has the new isolated Worker **nexus-publish-watchdog** (deployment `f08d5f6da62b4a1f9b2485316a027c66`). Verified immediately after upload: **0 cron triggers, no secret bindings, workers.dev disabled, previews disabled**. No existing Workers were modified.

## Activation sequence (requires approval)

1. **Complete:** Reviewed source and offline fixtures (CI passed); uploaded the new Worker, no public route and cron disabled.
2. **Owner action:** Create the least-privilege fine-grained GitHub token and securely configure encrypted Worker secret `GITHUB_ACTIONS_TOKEN` via the Cloudflare dashboard. Do not paste the token into a chat or commit.
3. Verify the Worker exposes the secret *binding name only* (not its value); only then enable cron `8,18,28,38,48,58 * * * *` UTC.
4. Verify one overdue-snapshot test yields an actual workflow_dispatch run in GitHub Actions, and a recent snapshot/active publisher yields no duplicate.
5. Review 24h logs and resulting publication cadence, then assess overlap/cost. Initially keep GitHub cron as redundant fallback.

**Do not enable cron before the secret is installed.** No keys are read or published in the frontend.

## Cost and failure modes

A 10-minute trigger is about **144 scheduled calls per day**. Cloudflare documents Free plan capacity of 100,000 requests/day and up to five cron triggers per account, subject to plan eligibility and limits. This Worker uses one public Pages request and up to two GitHub API requests per invocation. GitHub Actions minutes, credential rotation and Cloudflare trigger reliability are the main operational tradeoffs. If the GitHub API is unavailable, the Worker reports failure; it does not report a false success.

A status-only external uptime monitor needs no GitHub credential, but can only **detect** stale publication, not recover it. This design provides a narrow authenticated recovery trigger, but it does require approval of the added security dependency.

## Documentation

- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Cloudflare scheduled handlers](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/)
- [Cloudflare encrypted Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Workers pricing and limits](https://developers.cloudflare.com/workers/platform/pricing/)
- [GitHub workflow dispatch API and fine-grained token permissions](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)

**Recommendation (Proposed):** Approve a single Cloudflare Cron watchdog as a backup to existing GitHub scheduled collection. Do not migrate the current collector/host. The current code proposal alone does not activate scheduling.

## Deployment verification (November 19, 2026 EST)

Cloudflare API returned success for the uploaded module: `nexus-publish-watchdog`, deployment `f08d5f6da62b4a1f9b2485316a027c66`. A separate read-back confirmed **0 scheduled triggers**, **no secret bindings**, and workers.dev/preview URLs **disabled**. This is deliberately dormant, not a successful automatic recovery. The current Pages publisher and CBP/CBSA/511 collector are untouched. Enabling the schedule before the encrypted token is configured would only generate failures.
