# Nexus development contract

Read this, README.md, policy.json and CHECKPOINT.md at a material development boundary. Canonical Labs workflow: https://github.com/dotsthewarlock/labs-library/blob/main/workflow/STANDARD.md ; GPT guidance and release checklist in the same workflow directory. Labs Core and Library are read-only. The owner controls intent, scope and publication.

Objective: reliable shared three-crossing border observations, useful trustworthy commuter guidance, and bounded empirical phase discovery. AI-first refers to development cycles: one policy, small coherent modules, explicit interfaces, synthetic hosted tests, no chat reconstruction or speculative infrastructure.

Module map:
- .github/workflows/publish.yml: serialized sole live provider collection and Pages publication; native cron projection of policy.json. All current push/schedule/dispatch entry points share admission. Do not manually rerun pre-policy revisions.
- scripts/collection_policy.py, collection_admission.py: validate policy, shared admission using existing Actions reservation artifacts and actual collection-step clocks; no provider access.
- ops/cloudflare/nexus-publish-watchdog.mjs: optional backup dispatch only; consumes exact policy.json as NEXUS_POLICY non-secret JSON binding, with cron projected from watchdog.check_minutes. No direct provider calls, no public invocation, no automatic cancellation.
- scripts/fetch_live.py, source_policy.py, cbp_adapter.py, cbsa_adapter.py, adapter_common.py, ontario_511.py: collection, normalization, independent source cache and per-session attempt bounds. HTML-first CBSA, one bounded CSV fallback.
- scripts/observation_contract.py, observation_history.py, validate_snapshot.py: data and clock semantics. Do not conflate source observation, retrieval, assembly and publication.
- scripts/capture_diagnostics.py, capture_history.py, capture_forecast.py, capture_model.json, analyze_capture.py, audit_schedule.py, report_health.py, verify_publication.py: sanitized diagnostic, evidence and verification pipeline. Historical schemas retained; configured_interval_minutes means native cron, not discovery target.
- index.html/app.js/styles.css, decision.js, modules/*: current dashboard, decision, media and presentation contracts; board/dashboard/legacy paths and camera lab assets are compatibility/experimental surfaces. Preserve published routes and existing tests; classify via publish.yml, do not remove by age alone.
- DECISIONS_AND_BACKLOG.md: preserve applicable owner product decisions; policy.json supersedes operational timing only. pilot/, RELEASE_NOTES_*, CAMERA_DIAGNOSTICS.md and SOURCE_COVERAGE_MATRIX*: historical decisions/evidence and compatibility tests; not current operational policy.
- Capture Lab: application-specific dotsthewarlock/labs/nexus-capture-lab (separate authority), evidence schema consumer, no dispatch. Prepared phase candidate 6918588 is research, not active policy; reconcile before G8.

Validate policy projections, admission + scheduler scenarios, collector and evidence contracts in hosted synthetic CI. Use exact revision evidence for unaffected UI and historical provider connectivity; no live provider validation probes unless explicitly authorized. Do not relax concurrency, credential handling, provider protection, artifact provenance, mandatory gates or rollback. Never claim 12-minute guaranteed publication or agency freshness. Configuration changes need validated exact policy projection and authorized release, not source rewrites. No new infrastructure. G8 remains HOLD.
