# Hosted pinned workerd process CPU; not Cloudflare metered per-invocation CPU.
import json, pathlib, resource, statistics, subprocess
root=pathlib.Path("ops/cloudflare")
entry=root/"watchdog-cpu-entry.mjs"
cfg=root/"watchdog-cpu.capnp"
def run(body):
    entry.write_text("import {parity,workload} from './tests/watchdog-cpu-fixtures.mjs';\nexport default {async test(){"+body+"}};\n")
    before=resource.getrusage(resource.RUSAGE_CHILDREN)
    result=subprocess.run(["/tmp/workerd","test",str(cfg)],capture_output=True,text=True,timeout=35)
    after=resource.getrusage(resource.RUSAGE_CHILDREN)
    print(result.stdout, end="")
    if result.returncode:
        print(result.stderr)
        raise SystemExit(result.returncode)
    return (after.ru_utime-before.ru_utime+after.ru_stime-before.ru_stime)*1000
run("await parity()")
summary={}
for mode in ("incident","terminal","cooldown","recent"):
    values={"baseline":[],"candidate":[]}
    for i in range(5):
        for which in (("baseline","candidate") if i%2==0 else ("candidate","baseline")):
            values[which].append(round(run(f"await workload('{which}','{mode}',300)"),3))
    med={k:statistics.median(v) for k,v in values.items()}
    summary[mode]={"samples_ms":values,"median_ms":med,"delta_percent":round(100*(med["candidate"]/med["baseline"]-1),2)}
print("MATCHED_CPU "+json.dumps(summary,sort_keys=True))
# Previous CPU improvement is accepted at 9187621. Compare this small incident-only correction against that accepted baseline.
# Process CPU is synthetic; no more than 15% regression on either dispatch workload.
dispatch=[summary[k]["delta_percent"] for k in ("incident","terminal")]
if max(dispatch)>15:
    raise SystemExit("R6: material dispatch CPU regression; review measured profile")
