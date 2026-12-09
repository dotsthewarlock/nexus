using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
  (name = "main", worker = (
   modules = [
    (name = "main.mjs", esModule = embed "watchdog-cpu-entry.mjs"),
    (name = "tests/watchdog-cpu-fixtures.mjs", esModule = embed "../../tests/watchdog-cpu-fixtures.mjs"),
    (name = "ops/cloudflare/nexus-publish-watchdog.mjs", esModule = embed "nexus-publish-watchdog.mjs"),
    (name = "ops/cloudflare/watchdog-cpu-baseline.mjs", esModule = embed "watchdog-cpu-baseline.mjs")
   ],
   compatibilityDate = "2026-11-19",
   globalOutbound = "fixture"
  )),
  (name = "fixture", worker = (modules = [(name = "fixture.mjs", esModule = embed "watchdog-runtime-fixture.mjs")], compatibilityDate = "2026-11-19")),
  (name = "internet", network = (allow = []))
 ]
);
