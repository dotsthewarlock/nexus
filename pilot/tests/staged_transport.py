"""Local staging/transport check. No real publisher or external requests."""
import functools,http.server,json,os,pathlib,re,shutil,subprocess,tempfile,threading,urllib.request
from playwright.sync_api import sync_playwright, Error
ROOT=pathlib.Path(__file__).resolve().parents[2]
workflow=(ROOT/'.github/workflows/publish.yml').read_text()
block=workflow.split('      - name: Stage static website\n        run: |\n',1)[1].split('      - uses:',1)[0]
commands=[x.strip() for x in block.splitlines() if x.strip()]
assert all(x.startswith(('mkdir -p site','cp ','touch site/')) for x in commands),commands
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as td:
 tmp=pathlib.Path(td)/'candidate';shutil.copytree(ROOT,tmp,ignore=shutil.ignore_patterns('.git','__pycache__','qa-artifacts','previews','site'))
 shutil.copyfile(ROOT/'pilot/evidence/snapshot-47010410855.json',tmp/'data/live.json')
 subprocess.run(['sh','-eu','-c','\n'.join(commands)],cwd=tmp,check=True)
 site=tmp/'site'
 from hashlib import sha256
 for name in ('index.html','decision.js','dashboard.js','dashboard.css','classic-board.html','board.js','modules/observations.mjs'):
  assert (site/name).read_bytes()==(ROOT/name).read_bytes(),name
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(site)))
 thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
 url=f'http://127.0.0.1:{server.server_port}/'
 result={'stage':'pass','http':'pass','browser':'not run','fixture':'archived public snapshot; not current data'}
 try:
  for name in ('index.html','dashboard.js','decision.js','dashboard.css','classic-board.html','board.js','modules/observations.mjs','data/live.json'):
   with urllib.request.urlopen(url+name,timeout=5) as response:
    assert response.read()==(site/name).read_bytes(),name
    if name.endswith(('.js','.mjs')):assert response.headers.get_content_type() in ('text/javascript','application/javascript'),response.headers
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
   page=browser.new_page(viewport={'width':390,'height':844}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   # Do not contact external camera providers, even if an app adds an automatic request.
   page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
   try:
    page.goto(url,wait_until='domcontentloaded',timeout=8000)
    page.locator('.wait-cell').first.wait_for(timeout=8000)
    assert page.locator('.wait-cell').count()==6
    page.locator('#themeToggle').click(); theme=page.locator('html').get_attribute('data-theme')
    page.reload(wait_until='domcontentloaded');page.locator('.wait-cell').first.wait_for(timeout=8000)
    assert page.locator('html').get_attribute('data-theme')==theme
    assert not errors,errors
    result['browser']='pass: real local navigation, native module loading and theme persistence'
   except Error as e:
    if 'ERR_BLOCKED_BY_ADMINISTRATOR' not in str(e):raise
    result['browser']='blocked: ERR_BLOCKED_BY_ADMINISTRATOR; real module loading and origin persistence not established'
   finally:browser.close()
 finally:
  server.shutdown();server.server_close()
 (ROOT/'pilot/evidence/staged-transport.json').write_text(json.dumps(result,indent=2)+'\n')
 print(json.dumps(result,indent=2))
