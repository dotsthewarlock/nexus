using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
  (name = "main", worker = (
   modules = [
    (name = "tests/runtime.mjs", esModule = embed "runtime.mjs"),
    (name = "worker.mjs", esModule = embed "../worker.mjs"),
    (name = "source-discovery.mjs", esModule = embed "../source-discovery.mjs"),
    (name = "discovery-integration.mjs", esModule = embed "../discovery-integration.mjs"),
    (name = "cbp-diagnostics.mjs", esModule = embed "../cbp-diagnostics.mjs"),
    (name = "lifecycle.mjs", esModule = embed "../lifecycle.mjs"),
    (name = "export.mjs", esModule = embed "../export.mjs"),
    (name = "tests/lifecycle-fixture.mjs", esModule = embed "lifecycle-fixture.mjs"),
    (name = "tests/fixtures.mjs", esModule = embed "fixtures.mjs"),
    (name = "coordinator.mjs", esModule = embed "../coordinator.mjs"),
    (name = "collector.mjs", esModule = embed "../collector.mjs"),
    (name = "state.mjs", esModule = embed "../state.mjs"),
    (name = "storage.mjs", esModule = embed "../storage.mjs"),
    (name = "policy.mjs", esModule = embed "../policy.mjs"),
    (name = "snapshot.mjs", esModule = embed "../snapshot.mjs"),
    (name = "diagnostics.mjs", esModule = embed "../diagnostics.mjs"),
    (name = "adapters/common.mjs", esModule = embed "../adapters/common.mjs"),
    (name = "adapters/border.mjs", esModule = embed "../adapters/border.mjs"),
    (name = "adapters/ontario.mjs", esModule = embed "../adapters/ontario.mjs")
   ],
   compatibilityDate = "2026-11-19",
   globalOutbound = "fixture",
   durableObjectNamespaces = [
    (className = "NexusCollector", uniqueKey = "nexus-n1-synthetic", enableSql = true),
    (className = "StorageHarness", uniqueKey = "nexus-n1-recovery", enableSql = true),
    (className = "DiscoveryHarness", uniqueKey = "nexus-n1-discovery-084", enableSql = true),
    (className = "IntegratedCollector", uniqueKey = "nexus-n1-integrated-084", enableSql = true),
    (className = "DisabledCollector", uniqueKey = "nexus-n2-disabled", enableSql = true),
    (className = "InvalidCollector", uniqueKey = "nexus-n21-invalid", enableSql = true)
   ],
   durableObjectStorage = (localDisk = "state-disk"),
   bindings = [
    (name = "NEXUS_COLLECTOR", durableObjectNamespace = "NexusCollector"),
    (name = "HARNESS", durableObjectNamespace = "StorageHarness"),
    (name = "DISCOVERY", durableObjectNamespace = "DiscoveryHarness"),
    (name = "INTEGRATED", durableObjectNamespace = "IntegratedCollector"),
    (name = "DISABLED", durableObjectNamespace = "DisabledCollector"),
    (name = "INVALID", durableObjectNamespace = "InvalidCollector"),
    (name = "NEXUS_COLLECT_ENABLED", text = "true"),
    (name = "NEXUS_REVISION", text = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
    (name = "ONTARIO_511_API_KEY", text = "synthetic-key-not-secret"),
    (name = "NEXUS_CBP_DIAGNOSTICS_ENABLED", text = "true"),
    (name = "NEXUS_CBP_DIAGNOSTICS_TOKEN", text = "fixture_only_abcdefghijklmnopqrstuvwxyz_123456789")
   ]
  )),
  (name = "fixture", worker = (
   modules = [(name = "runtime-fixture.mjs", esModule = embed "runtime-fixture.mjs"),(name = "fixtures.mjs", esModule = embed "fixtures.mjs")],
   compatibilityDate = "2026-11-19",
   globalOutbound = "internet"
  )),
  (name = "state-disk", disk = (path = "/tmp/nexus-n1-state", writable = true)),
  (name = "internet", network = (allow = []))
 ]
);
