"""Actual HTTP-origin diagnostics acceptance with synthetic data only.
No upstream requests; staging mirrors the existing publisher.
"""
import functools
import http.server
import json
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from dashboard_mobile_qa import snapshot, ago
ROOT=Path(__file__).resolve().parents[1]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass


def main():
    with tempfile.TemporaryDirectory() as td:
        tmp=Path(td);root=tmp/'candidate';shutil.copytree(ROOT,root,ignore=shutil.ignore_patterns('.git','qa-artifacts','site','__pycache__'))
        fixture=snapshot();fixture['collection']={'run_id':'123456789','trigger':'local'}
        fixture['sources']['ontario511']={'status':'ok','retrieved_at':ago(1),'last_success_at':ago(1)}
        fixture['supplemental']['ontario511_events']=[{'roadway':'Huron Church Road','description':'<img src=x onerror=alert(1)>','direction':'Northbound','is_full_closure':True,'last_updated':ago(2),'start_at':ago(10),'planned_end_at':ago(-30),'schedule':{'kind':'none'}}]
        (root/'data/live.json').write_text(json.dumps(fixture))
        block=(root/'.github/workflows/publish.yml').read_text().split('      - name: Stage static website\n        run: |\n',1)[1].split('      - uses:',1)[0]
        commands=[s.strip() for s in block.splitlines() if s.strip()];assert all(s.startswith(('mkdir -p site','cp ','touch site/')) for s in commands)
        subprocess.run(['sh','-eu','-c','\n'.join(commands)],cwd=root,check=True)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(root/'site')))
        threading.Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}/'
        try:
            with sync_playwright() as p:
                exe=next((shutil.which(x) for x in ('google-chrome','chromium','chromium-browser') if shutil.which(x)),None)
                browser=p.chromium.launch(executable_path=exe,args=['--no-sandbox']);ctx=browser.new_context(viewport={'width':390,'height':844})
                outgoing=[];errors=[];requests=[];response={};state={'fail':False}
                def route(r):
                    if not r.request.url.startswith(origin):outgoing.append(r.request.url);r.abort();return
                    requests.append(r.request.url)
                    if state['fail'] and '/data/live.json' in r.request.url:r.fulfill(status=503,body='SYNTHETIC_PRIVATE_ERROR')
                    else:r.continue_()
                ctx.route('**/*',route);page=ctx.new_page();page.on('pageerror',lambda e:errors.append(type(e).__name__));page.on('response',lambda r:response.update({r.url.split('?')[0]:(r.status,r.headers.get('content-type',''))}))
                page.add_init_script("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copied=text}}})")
                page.goto(origin,wait_until='domcontentloaded');expect(page.locator('.wait-cell')).to_have_count(6);expect(page.locator('#summary')).to_contain_text('CBSA checked')
                expect(page.locator('#roadAdvisories')).to_be_visible()
                expect(page.locator('#roadAdvisoryLead')).to_contain_text('Reported road closure')
                expect(page.locator('#roadAdvisorySummary')).to_contain_text('1 material')
                summary=page.locator('#roadAdvisorySummary')
                assert summary.bounding_box()['height']>=47.5
                summary.focus();page.keyboard.press('Enter')
                expect(page.locator('#roadAdvisoryList')).to_be_visible()
                expect(page.locator('#roadAdvisoryList')).to_contain_text('<img src=x')
                assert page.locator('#roadAdvisoryList img').count()==0
                expect(page.locator('#roadAdvisoryList')).to_contain_text('Ontario 511')
                for width in (320,390):
                    page.set_viewport_size({'width':width,'height':640})
                    page.add_style_tag(content='html{font-size:32px!important}')
                    page.evaluate("window.dispatchEvent(new Event('resize'))")
                    expect(page.locator('html')).to_have_attribute('data-large-text','true')
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                assert not errors and not outgoing
                browser.close()
                print('PASS A1 actual HTTP origin, keyboard disclosure, safe text, regional provenance and reflow')
        finally:server.shutdown();server.server_close()
if __name__=='__main__':main()
