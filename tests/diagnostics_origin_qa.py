"""Actual HTTP-origin diagnostics acceptance with synthetic data only.
No upstream requests; staging mirrors the existing publisher.
"""
import functools
from datetime import datetime, timedelta
import http.server
import json
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from dashboard_mobile_qa import snapshot
ROOT=Path(__file__).resolve().parents[1]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass


def main():
    with tempfile.TemporaryDirectory() as td:
        tmp=Path(td);root=tmp/'candidate';shutil.copytree(ROOT,root,ignore=shutil.ignore_patterns('.git','qa-artifacts','site','__pycache__'))
        fixture=snapshot();fixture['collection']={'run_id':'123456789','trigger':'local'}
        (root/'data/live.json').write_text(json.dumps(fixture))
        block=(root/'.github/workflows/publish.yml').read_text().split('      - name: Stage static website\n',1)[1].split('\n      - ',1)[0].split('        run: |\n',1)[1]
        commands=[s.strip() for s in block.splitlines() if s.strip()];assert all(s.startswith(('mkdir -p site','cp ','touch site/')) for s in commands)
        subprocess.run(['sh','-eu','-c','\n'.join(commands)],cwd=root,check=True)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(root/'site')))
        threading.Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}/'
        try:
            with sync_playwright() as p:
                exe=next((shutil.which(x) for x in ('google-chrome','chromium','chromium-browser') if shutil.which(x)),None)
                browser=p.chromium.launch(executable_path=exe,args=['--no-sandbox']);ctx=browser.new_context(viewport={'width':390,'height':844})
                outgoing=[];errors=[];requests=[];response={};state={'fail':False,'fixture':fixture}
                def route(r):
                    if not r.request.url.startswith(origin):outgoing.append(r.request.url);r.abort();return
                    requests.append(r.request.url)
                    if state['fail'] and '/data/live.json' in r.request.url:r.fulfill(status=503,body='SYNTHETIC_PRIVATE_ERROR')
                    elif '/data/live.json' in r.request.url:r.fulfill(status=200,content_type='application/json',body=json.dumps(state['fixture']))
                    else:r.continue_()
                ctx.route('**/*',route);page=ctx.new_page();page.on('pageerror',lambda e:errors.append(type(e).__name__));page.on('response',lambda r:response.update({r.url.split('?')[0]:(r.status,r.headers.get('content-type',''))}))
                page.add_init_script("""Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copied=text}}});window.__minuteCallbacks=[];const schedule=window.setInterval.bind(window);window.setInterval=(fn,ms,...args)=>{if(ms===60000)window.__minuteCallbacks.push(()=>fn(...args));return schedule(fn,ms,...args)};""")
                page.goto(origin,wait_until='domcontentloaded');expect(page.locator('.wait-cell')).to_have_count(6);expect(page.locator('#summary')).to_contain_text('CBSA checked')
                status,mime=response[origin+'modules/diagnostics.mjs'];assert status==200 and 'javascript' in mime
                # Exercise the actual existing visibility and periodic callbacks without a real minute delay.
                def completed_check(action):
                    before=sum('/data/live.json' in u for u in requests)
                    action()
                    expect(page.locator('#refresh')).to_have_attribute('aria-busy','false')
                    assert sum('/data/live.json' in u for u in requests)==before+1
                completed_check(lambda:page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"))
                completed_check(lambda:page.evaluate("window.__minuteCallbacks[0]()"))
                completed_check(lambda:page.evaluate("window.__minuteCallbacks[0]()"))
                # Pause, resume (one existing snapshot request), then pause to isolate export effects.
                page.locator('#settingsOpen').click();page.locator('#pauseUpdates').click()
                completed_check(lambda:page.locator('#pauseUpdates').click())
                page.locator('#pauseUpdates').click();page.locator('#settingsClose').click();page.wait_for_function('!history.state?.nexusSurface')
                page.locator('#refresh').click();expect(page.locator('#refreshState')).to_contain_text('Snapshot check complete')
                newer=json.loads(json.dumps(fixture));newer['collection']['run_id']='123456790';newer['generated_at']=(datetime.fromisoformat(fixture['generated_at'].replace('Z','+00:00'))+timedelta(seconds=1)).isoformat()
                state['fixture']=newer;page.locator('#refresh').click();expect(page.locator('#refreshState')).to_contain_text('Snapshot check complete')
                state['fixture']=fixture;page.locator('#refresh').click();expect(page.locator('#refreshState')).to_contain_text('Snapshot check complete')
                state['fixture']=newer;state['fail']=True;page.locator('#refresh').click();expect(page.locator('#summary')).to_contain_text('Snapshot fetch failed');expect(page.locator('.wait-cell')).to_have_count(6)
                page.locator('#sourceDetails').click();expect(page.locator('#sourceDialog')).to_be_visible();before=len(requests);button=page.locator('#copyDiagnostics');assert button.bounding_box()['height']>=47.5
                button.click();expect(page.locator('#diagnosticExportStatus')).to_contain_text('copied');text=page.evaluate('window.__copied');v=json.loads(text)
                assert v['schema']=='nexus-client-diagnostics-v1' and v['snapshot']['run_id']=='123456790' and v['module_status']=='loaded'
                assert 'refresh_failed' in [e['code'] for e in v['events']] and 'refresh_ok' in [e['code'] for e in v['events']]
                refreshes=[e['refresh'] for e in v['events'] if 'refresh' in e]
                assert any(r['reason']=='initial' and r['transition']=='initial' and r['snapshot']['run_id']=='123456789' and r['duration_ms'] is not None and r['first_seen_at'] for r in refreshes)
                assert any(r['reason']=='manual' and r['transition']=='failed' and r['received_at'] is None for r in refreshes)
                assert {r['transition'] for r in refreshes}>={'initial','unchanged','newer','older','failed'}
                accepted=[r for r in refreshes if r['transition'] in ('newer','older','failed')]
                assert all(r['snapshot']['run_id']=='123456790' for r in accepted)
                assert len({r['first_seen_at'] for r in accepted})==1
                assert all('ca_regular' in r['freshness'] and 'us_nexus' in r['freshness'] for r in refreshes)
                assert {r['reason'] for r in refreshes}>={'initial','manual','periodic','visible','resume'}
                initial=next(r for r in refreshes if r['transition']=='initial')
                assert initial['selection']=={'vehicle':'passenger','lane':'nexus'} and initial['operator_report_current'] is True
                assert all(initial['freshness'][k]['current']==3 and 60<=initial['freshness'][k]['min_observation_age_seconds']<=240 for k in ('ca_regular','us_regular','us_nexus','ca_selected','us_selected'))
                assert all(r['duration_ms'] is not None and r['duration_ms']>=0 for r in refreshes)
                assert all(r['first_seen_at']==initial['first_seen_at'] for r in refreshes if r['snapshot']['run_id']=='123456789')
                assert len(text.encode())<=262144
                assert 'SYNTHETIC_PRIVATE_ERROR' not in text and origin not in text and len(v['events'])<=720
                assert v['retention']['record_limit']==720 and v['retention']['byte_limit']==262144 and not v['retention']['truncated']
                summaries=[e for e in v['events'] if 'aggregate' in e]
                assert len(summaries)==1 and summaries[0]['refresh']['reason']=='periodic' and summaries[0]['aggregate']['check_count']==2
                assert summaries[0]['aggregate']['latency']['sample_count']==2 and summaries[0]['aggregate']['latency']['missing_count']==0
                assert v['retention']['retained_checks']==len(refreshes)+1
                page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('PRIVATE_CLIPBOARD_ERROR')}}})")
                button.click();field=page.locator('#diagnosticExport');expect(field).to_be_visible();expect(field).to_be_focused();assert field.get_attribute('readonly') is not None;assert 'PRIVATE_CLIPBOARD_ERROR' not in field.input_value()
                page.set_viewport_size({'width':320,'height':640});page.add_style_tag(content='html{font-size:32px!important}')
                # CSS-injected text scaling is not a native viewport event. Use the
                # inherited M3 fixture methodology and wait for actual reflow.
                page.evaluate("window.dispatchEvent(new Event('resize'))")
                expect(page.locator('html')).to_have_attribute('data-large-text','true')
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                assert page.locator('#sourceDialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
                box=field.bounding_box();assert box and box['x']>=0 and box['x']+box['width']<=321,box
                assert len(requests)==before and not outgoing
                page.evaluate("window.dispatchEvent(new Event('pagehide'));window.dispatchEvent(new Event('pageshow'))")
                assert not field.is_visible() and field.input_value()==''
                button.click();expect(field).to_be_visible();cleared=json.loads(field.input_value());assert not cleared['events'] and cleared['retention']['dropped_records']==0
                assert len(requests)==before and not outgoing
                page.locator('#sourceClose').click();page.wait_for_function('!history.state?.nexusSurface');expect(page.locator('#sourceDetails')).to_be_focused();assert field.input_value()=='' and not field.is_visible()
                state['fail']=False;page.reload(wait_until='domcontentloaded');expect(page.locator('#summary')).to_contain_text('CBSA checked');page.locator('#sourceDetails').click();page.locator('#copyDiagnostics').click();v=json.loads(page.evaluate('window.__copied'));assert 'refresh_failed' not in [e['code'] for e in v['events']];assert not errors and not outgoing
                print('PASS diagnostics actual origin, module MIME, clipboard/fallback, failure retention, local session reset, no export network, 320px/200% and focus')
                browser.close()
        finally:server.shutdown();server.server_close()
if __name__=='__main__':main()
