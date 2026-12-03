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
                # Actual provider reachability/playback: do not fake third-party video.
                live = browser.new_context(viewport={'width':390,'height':844})
                results = []
                for crossing in ('tunnel','ambassador'):
                    for direction in ('ca','us'):
                        page = live.new_page()
                        result = {'crossing':crossing,'direction':direction,'playback':'unverified'}
                        try:
                            page.goto(url+'classic-board.html?direction='+direction+'&crossing='+crossing,wait_until='domcontentloaded',timeout=15000)
                            page.locator(f'button[data-camera="{crossing}"]').click(timeout=10000)
                            result['provider_url'] = page.locator('#cameraFrame').get_attribute('src')
                            end = time.monotonic()+12
                            while time.monotonic()<end:
                                for frame in page.frames[1:]:
                                    try:
                                        videos = frame.locator('video')
                                        for v in videos.all():
                                            state=v.evaluate('(v)=>({ready:v.readyState,time:v.currentTime,paused:v.paused,width:v.videoWidth})',timeout=1000)
                                            if state['ready']>=2 and state['width']>0 and state['time']>0 and not state['paused']:
                                                result['playback']='observed'
                                                break
                                        if result['playback']=='observed':break
                                    except Exception:
                                        pass
                                if result['playback']=='observed':break
                                page.wait_for_timeout(500)
                            result['frames']=[f.url.split('?')[0] for f in page.frames[1:]]
                        except Exception as e:
                            result['error']=type(e).__name__
                        finally:
                            page.close()
                        results.append(result)
                        print('PROVIDER',json.dumps(result),flush=True)
                browser.close()
                print('Provider playback observations:',json.dumps(results),flush=True)
        finally:
            server.shutdown()
            server.server_close()

if __name__ == '__main__':
    main()
