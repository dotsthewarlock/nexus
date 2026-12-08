using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
  (name = "main", worker = (
   modules = [
    (name = "main.mjs", esModule = embed "watchdog-runtime.mjs"),
    (name = "tests/watchdog-fixtures.mjs", esModule = embed "tests/watchdog-fixtures.mjs"),
    (name = "ops/cloudflare/nexus-publish-watchdog.mjs", esModule = embed "ops/cloudflare/nexus-publish-watchdog.mjs")
   ],
   compatibilityDate = "2026-11-19",
   globalOutbound = "fixture"
  )),
  (name = "fixture", worker = (modules = [(name = "fixture.mjs", esModule = embed "watchdog-runtime-fixture.mjs")], compatibilityDate = "2026-11-19")),
  (name = "internet", network = (allow = []))
 ]
);
