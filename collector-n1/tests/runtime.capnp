using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
  (name = "main", worker = (
   modules = [
    (name = "tests/runtime.mjs", esModule = embed "runtime.mjs"),
    (name = "worker.mjs", esModule = embed "../worker.mjs"),
    (name = "migration.mjs", esModule = embed "../migration.mjs"),
    (name = "export.mjs", esModule = embed "../export.mjs"),
    (name = "tests/migration-fixture.mjs", esModule = embed "migration-fixture.mjs"),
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
    (className = "DisabledCollector", uniqueKey = "nexus-n2-disabled", enableSql = true)
   ],
   durableObjectStorage = (localDisk = "state-disk"),
   bindings = [
    (name = "NEXUS_COLLECTOR", durableObjectNamespace = "NexusCollector"),
    (name = "HARNESS", durableObjectNamespace = "StorageHarness"),
    (name = "DISABLED", durableObjectNamespace = "DisabledCollector"),
    (name = "NEXUS_MIGRATION_TOKEN", text = "synthetic-migration-token-0123456789abcdef"),
    (name = "NEXUS_COLLECT_ENABLED", text = "true"),
    (name = "NEXUS_REVISION", text = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
    (name = "ONTARIO_511_API_KEY", text = "synthetic-key-not-secret")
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
