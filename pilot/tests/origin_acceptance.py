"""Release gate: actual staged HTTP origin, native imports, persistence and camera handoff.
Synthetic fixture only for inspection data. Provider playback probe is reported separately.
"""
import functools
import http.server
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests'))
from dashboard_mobile_qa import snapshot

block = (ROOT / '.github/workflows/publish.yml').read_text().split(
    '      - name: Stage static website\n        run: |\n', 1)[1].split('      - uses:', 1)[0]
commands = [line.strip() for line in block.splitlines() if line.strip()]
assert all(c.startswith(('mkdir -p site', 'cp ', 'touch site/')) for c in commands)
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

def main():
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        candidate = tmp / 'candidate'
        shutil.copytree(ROOT, candidate, ignore=shutil.ignore_patterns('.git', 'site', 'qa-artifacts', '__pycache__'))
        (candidate / 'data/live.json').write_text(json.dumps(snapshot()))
        subprocess.run(['sh', '-eu', '-c', '\n'.join(commands)], cwd=candidate, check=True)
        shutil.move(str(candidate / 'site'), str(tmp / 'nexus'))
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=td))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/nexus/'
        try:
            with sync_playwright() as p:
                exe = next((shutil.which(x) for x in ('google-chrome', 'chromium', 'chromium-browser') if shutil.which(x)), None)
                browser = p.chromium.launch(executable_path=exe, args=['--no-sandbox'])
                context = browser.new_context(viewport={'width':390,'height':844}, color_scheme='light')
                # Only external media is substituted for deterministic handoff tests.
                context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.fulfill(status=200, content_type='text/html', body='<p>Provider boundary fixture</p>'))
                errors, responses = [], {}
                def instrument(page):
                    page.on('pageerror', lambda e: errors.append(str(e)))
                    page.on('response', lambda r: responses.update({urlparse(r.url).path: (r.status, r.headers.get('content-type',''))}) if r.url.startswith(url) else None)
                def ready(page):
                    expect(page.locator('.wait-cell')).to_have_count(6)
                    expect(page.locator('#coverageStatus')).to_contain_text('3/3')
                    expect(page.locator('#summary')).to_contain_text('CBSA checked')
                page = context.new_page()
                instrument(page)
                page.goto(url, wait_until='domcontentloaded')
                ready(page)
                for asset in ('dashboard.js','decision.js','modules/observations.mjs','data/live.json'):
                    status, mime = responses['/nexus/'+asset]
                    assert status == 200, (asset,status)
                    if asset.endswith(('.mjs','.js')):
                        assert 'javascript' in mime, (asset,mime)
                expect(page.locator('#vehicleSelect')).to_have_value('passenger')
                expect(page.locator('#laneSelect')).to_have_value('nexus')
                page.locator('#themeToggle').click()
                expect(page.locator('html')).to_have_attribute('data-theme','dark')
                page.locator('#settingsOpen').click()
                page.locator('#sortToggle').click()
                page.locator('[data-sort="ca"]').click()
                page.locator('#settingsClose').click()
                expect(page.locator('.crossing-row .crossing-name').first).to_have_text('Gordie Howe')
                page.reload(wait_until='domcontentloaded')
                ready(page)
                expect(page.locator('html')).to_have_attribute('data-theme','dark')
                expect(page.locator('#sortToggle')).to_contain_text('Lowest Canada wait')
                expect(page.locator('.crossing-row .crossing-name').first).to_have_text('Gordie Howe')
                newpage = context.new_page()
                instrument(newpage)
                newpage.goto(url, wait_until='domcontentloaded')
                ready(newpage)
                expect(newpage.locator('html')).to_have_attribute('data-theme','dark')
                expect(newpage.locator('#sortToggle')).to_contain_text('Lowest Canada wait')
                newpage.close()
                for width in (320,360,390,430,1024):
                    page.set_viewport_size({'width':width,'height':844})
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
                page.set_viewport_size({'width':390,'height':844})
                for crossing in ('tunnel','ambassador','gordie'):
                    for direction in ('ca','us'):
                        page.goto(url, wait_until='domcontentloaded')
                        ready(page)
                        page.locator(f'button[data-crossing="{crossing}"][data-direction="{direction}"]').click()
                        expect(page.locator('#detailDialog')).to_be_visible()
                        with page.expect_navigation(wait_until='domcontentloaded'):
                            page.locator('#cameraViewer').click()
                        assert parse_qs(urlparse(page.url).query) == {'direction':[direction],'crossing':[crossing]}
                        expect(page.locator('#intoCa' if direction=='ca' else '#intoUs')).to_have_attribute('aria-pressed','true')
                        button = page.locator(f'button[data-camera="{crossing}"]')
                        expect(button).to_be_visible()
                        if crossing == 'gordie':
                            expect(button).to_be_disabled()
                        else:
                            expect(button).to_be_focused()
                            button.click()
                            expect(page.locator('#cameraDialog')).to_be_visible()
                            expect(page.locator('#cameraSubtitle')).to_contain_text('Into Canada' if direction=='ca' else 'Into USA')
                            src = page.locator('#cameraFrame').get_attribute('src')
                            assert src and src.startswith('https://'), (crossing,direction,src)
                            if crossing == 'ambassador':
                                assert src.endswith('cam1.html' if direction=='ca' else 'cam2.html'), src
                            else:
                                assert src.endswith('794566d4-a75e-3cd1-6f95-2d60e54f2fdb' if direction=='ca' else '4aea1c45-d402-3690-afae-fe635942da82'), src
                            page.locator('#closeCamera').click()
                            expect(page.locator('#cameraDialog')).not_to_be_visible()
                            assert page.locator('#cameraFrame').get_attribute('src') is None
                        print('PASS handoff',crossing,direction,flush=True)
                assert not errors, errors
                print('PASS native module HTTP transport, reload/new-tab preferences, responsive widths, six contextual handoffs',flush=True)
                context.close()
                # Compare the unchanged camera integration with the actual public baseline.
                # No fake media, no provider restriction bypass, no video capture.
                import re
                live = browser.new_context(viewport={'width':390,'height':844})
                results = []
                public = 'https://dotsthewarlock.github.io/nexus/classic-board.html?release_probe=alpha2'
                for crossing in ('tunnel','ambassador'):
                    for direction in ('ca','us'):
                        pair = []
                        for label, address in (('production-baseline',public),('candidate',url+'classic-board.html?direction='+direction+'&crossing='+crossing)):
                            page = live.new_page()
                            result = {'target':label,'crossing':crossing,'direction':direction,'playback':'unverified','documents':[],'provider_message':[]}
                            def document_response(r):
                                if r.request.resource_type=='document' and urlparse(r.url).hostname in ('iframe.dacast.com','ambassador.solutionspal.com'):
                                    result['documents'].append({'host':urlparse(r.url).hostname,'status':r.status})
                            page.on('response',document_response)
                            try:
                                page.goto(address,wait_until='domcontentloaded',timeout=15000)
                                if label=='production-baseline':
                                    page.locator('#intoCa' if direction=='ca' else '#intoUs').click(timeout=10000)
                                page.locator(f'button[data-camera="{crossing}"]').click(timeout=10000)
                                result['provider_url'] = page.locator('#cameraFrame').get_attribute('src')
                                end = time.monotonic()+12
                                clicked=False
                                times={}
                                while time.monotonic()<end:
                                    for frame in page.frames[1:]:
                                        try:
                                            body=frame.locator('body').inner_text(timeout=750).lower()
                                            for word in ('content blocked','access denied','forbidden','not allowed','not available','unavailable','not found','403','error'):
                                                if word in body and word not in result['provider_message']:
                                                    result['provider_message'].append(word)
                                        except Exception:
                                            pass
                                        try:
                                            for i,v in enumerate(frame.locator('video').all()):
                                                state=v.evaluate('(v)=>({ready:v.readyState,time:v.currentTime,paused:v.paused,width:v.videoWidth})',timeout=750)
                                                key=(frame.url,i)
                                                prior=times.get(key)
                                                times[key]=state['time']
                                                if state['ready']>=2 and state['width']>0 and not state['paused'] and prior is not None and state['time']>prior+0.05:
                                                    result['playback']='observed'
                                                    break
                                            if result['playback']=='observed':break
                                            if not clicked:
                                                play=frame.get_by_role('button',name=re.compile(r'^(play|play video|resume)$',re.I)).first
                                                if not play.is_visible():
                                                    play=frame.locator('button[aria-label*="Play" i], .vjs-big-play-button, .jw-icon-playback').first
                                                if play.is_visible():
                                                    play.click(timeout=1500)
                                                    clicked=True
                                        except Exception:
                                            pass
                                    if result['playback']=='observed':break
                                    page.wait_for_timeout(500)
                                result['play_control_clicked']=clicked
                            except Exception as e:
                                result['error']=type(e).__name__
                            finally:
                                page.close()
                            results.append(result)
                            pair.append(result)
                            print('PROVIDER',json.dumps(result),flush=True)
                        assert pair[0].get('provider_url')==pair[1].get('provider_url') and pair[0].get('provider_url'), pair
                        assert not (pair[0]['playback']=='observed' and pair[1]['playback']!='observed'), 'Candidate playback not established where production played: '+json.dumps(pair)
                browser.close()
                print('Provider comparison observations:',json.dumps(results),flush=True)
        finally:
            server.shutdown()
            server.server_close()

if __name__ == '__main__':
    main()
