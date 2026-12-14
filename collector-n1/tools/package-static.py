"""Allowlisted static publication package. Never fetches or collects."""
from pathlib import Path
import argparse
import hashlib
import json
import shutil
import sys

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from scripts.validate_snapshot import validate
from scripts.capture_history import collection, MAX

ASSETS="""index.html styles.css app.js decision.js camera-diagnostics.html
board.css board.js legacy.html dashboard.css dashboard.js classic-board.html
modules/observations.mjs modules/presentation.mjs modules/media.mjs modules/diagnostics.mjs
modules/collector-endpoint.mjs modules/collector-transport.mjs
camera-timeout-lab.html camera-timeout-lab.js camera-one-tap-timeout.html camera-one-tap-timeout.js
camera-resume-candidates.html camera-resume-candidates.js camera-alternatives.html
camera-lab-v3.html camera-navigation-lab.html camera-modal-viability.html camera-modal-autoplay.html
camera-pill-lifecycle.html camera-switch-reliability.html camera-playback-handoff.html
camera-player-control-lab.html camera-mini-modal-lab.html camera-one-tap-lab.html""".split()

def checked(path, expected, limit):
    path=Path(path)
    if path.stat().st_size>limit: raise ValueError('asset size')
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=expected: raise ValueError('asset digest')
    return raw,json.loads(raw)

def package(destination,fallback,fallback_sha,history,history_sha):
    dest=Path(destination)
    if dest.exists(): raise ValueError('destination already exists')
    raw,snapshot=checked(fallback,fallback_sha,262144)
    validate(snapshot)
    hraw,feed=checked(history,history_sha,MAX)
    if not isinstance(feed,dict) or feed.get('schema')!='nexus-capture-history-v1' or not isinstance(feed.get('entries'),list) or len(feed['entries'])>1536:
        raise ValueError('history schema')
    if not all(isinstance(e,dict) and collection(e.get('collection')) is not None for e in feed['entries']):
        raise ValueError('history entries')
    for name in ASSETS:
        if not (ROOT/name).is_file(): raise ValueError('missing required asset')
    dest.mkdir(parents=True)
    for name in ASSETS:
        target=dest/name
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(ROOT/name,target)
    (dest/'data').mkdir()
    (dest/'data/live.json').write_bytes(raw)
    (dest/'data/capture-history.json').write_bytes(hraw)
    (dest/'.nojekyll').touch()
    return len(ASSETS)+3

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--out',required=True)
    p.add_argument('--fallback',required=True)
    p.add_argument('--fallback-sha',required=True)
    p.add_argument('--history',required=True)
    p.add_argument('--history-sha',required=True)
    args=p.parse_args()
    try:
        print('Packaged static site:',package(args.out,args.fallback,args.fallback_sha,args.history,args.history_sha),'files')
    except Exception:
        sys.exit('Static package rejected: verify exact fallback/history identities and required assets.')
