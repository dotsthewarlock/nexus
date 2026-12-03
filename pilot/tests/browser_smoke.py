"""Offline Chromium DOM tests. No navigation or network: managed URL policy blocks all URLs.
Inlines actual candidate HTML/CSS/JS as a fixture; module loading/host behavior is NOT tested.
"""
from pathlib import Path
import json,re
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
now=datetime(2026,12,3,1,18,55,tzinfo=timezone.utc)
fixture=json.loads((ROOT/'pilot/evidence/snapshot-47010410855.json').read_text())
def setup(page,data,classic=False):
 page.clock.install(time=now)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 name='classic-board.html' if classic else 'index.html'
 markup=(ROOT/name).read_text()
 markup=re.sub(r'<script\b[^>]*>.*?</script>', '',markup,flags=re.S|re.I)
 css=(ROOT/('board.css' if classic else 'dashboard.css')).read_text()
 markup=re.sub(r'<link\b[^>]*rel="stylesheet"[^>]*>',lambda m:'<style>'+css+'</style>',markup)
 page.set_content(markup)
 page.evaluate('data=>{window.__fixture=data;window.fetch=async()=>({ok:true,json:async()=>structuredClone(window.__fixture)});}',data)
 page.add_script_tag(content=(ROOT/'decision.js').read_text())
 if classic:
  page.add_script_tag(content=(ROOT/'board.js').read_text())
  page.locator('button[data-camera="tunnel"]').wait_for()
 else:
  model=(ROOT/'modules/observations.mjs').read_text().replace('export ','')
  # Same module body, lexical import alias; transport and MIME are separate gates.
  dashboard=(ROOT/'dashboard.js').read_text();dashboard=re.sub(r'^import[^\n]*\n','',dashboard,flags=re.M)
  extra='\n'.join((ROOT/'modules'/name).read_text().replace('export ','') for name in ('presentation.mjs','media.mjs','diagnostics.mjs'))
  page.add_script_tag(content='(()=>{'+model+'\n'+extra+'\nconst classifyObservation=classify;\n'+dashboard+'\n})();')
  page.locator('.wait-cell').first.wait_for()
 return errors
results=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width in (320,360,390,430,1024):
  page=browser.new_page(viewport={'width':width,'height':800});errors=setup(page,fixture)
  assert page.locator('.wait-cell').count()==6
  assert page.locator('#vehicleSelect').input_value()=='passenger'
  assert page.locator('#laneSelect').input_value()=='nexus'
  assert '2/3' in page.locator('#coverageStatus').inner_text()
  assert 'time unknown' in page.locator('#crossingRows').inner_text()
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'overflow {width}'
  cell=page.locator('button[data-crossing="tunnel"][data-direction="ca"]');cell.focus();page.evaluate("window.dispatchEvent(new Event('resize'))");assert cell.evaluate('el=>el===document.activeElement'),f'focus {width}'
  cell.click();assert page.locator('#detailDialog').evaluate('d=>d.open');assert 'direction=ca&crossing=tunnel' in page.locator('#cameraViewer').get_attribute('href')
  page.locator('#detailClose').click();assert cell.evaluate('el=>el===document.activeElement')
  page.locator('#settingsOpen').click();page.locator('#sortToggle').click();page.locator('[data-sort="ca"]').click();page.locator('#settingsClose').click();assert '2 of 3' in page.locator('#sortStatus').inner_text()
  page.locator('#themeToggle').click();assert page.locator('html').get_attribute('data-theme') in ('dark','light')
  page.evaluate("document.documentElement.style.fontSize='32px';window.dispatchEvent(new Event('resize'))")
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'200% overflow {width}'
  assert not errors,errors
  results.append({'width':width,'status':'pass','checks':'defaults, six cells, closure time, coverage, sorting, modal, focus, theme, 200% horizontal overflow'})
  page.close()
 page=browser.new_page(viewport={'width':390,'height':800});errors=setup(page,fixture,classic=True);assert not errors,errors;results.append({'classic':'pass','checks':'existing camera control; no query navigation or playback'});page.close()
 page=browser.new_page(viewport={'width':390,'height':800});errors=setup(page,fixture);page.evaluate("window.__fixture={...window.__fixture,directions:[]}");page.locator('#refresh').click();page.wait_for_function("document.getElementById('summary').textContent.includes('Snapshot fetch failed')");assert page.locator('.wait-cell').count()==6;assert not errors,errors;results.append({'invalid_snapshot':'pass'});page.close()
 browser.close()
(ROOT/'pilot/evidence/browser-results.json').write_text(json.dumps({'environment':'Chromium inline fixture; navigation blocked by managed policy; no origin persistence, module transport or remote playback tested','results':results},indent=2)+'\n');print(json.dumps(results,indent=2))
