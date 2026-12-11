"""Nexus 0.3 release candidate: actual-origin, comparative and bounded provider QA.
No publication, credentials, live collector calls or media capture. Synthetic waits only.
"""
import functools, http.server, json, os, re, shutil, subprocess, sys, tempfile, threading, time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tests'))
from dashboard_mobile_qa import snapshot
BASE='8f4e68b0ec117ff7029dadc169d26d1b8a1639f9'
OUT=ROOT/'qa-artifacts';OUT.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass

def stage(src,target,data):
 block=(src/'.github/workflows/publish.yml').read_text().split('      - name: Stage static website\n',1)[1].split('\n      - ',1)[0].split('        run: |\n',1)[1]
 commands=[s.strip() for s in block.splitlines() if s.strip()]
 assert all(s.startswith(('mkdir -p site','cp ','touch site/')) for s in commands)
 (src/'data/live.json').write_text(json.dumps(data))
 subprocess.run(['sh','-eu','-c','\n'.join(commands)],cwd=src,check=True)
 shutil.move(src/'site',target)

def ready(page):
 expect(page.locator('.wait-cell')).to_have_count(6)
 expect(page.locator('#summary')).to_contain_text('CBSA checked')

def choose(page,crossing,direction):
 page.locator(f'button[data-crossing="{crossing}"][data-direction="{direction}"]').click()
 expect(page.locator('#detailDialog')).to_be_visible()

def back(page,target):
 try:
  page.wait_for_function("surface=>history.state?.nexusSurface===surface",arg=target,timeout=5000) if target else page.wait_for_function("!history.state?.nexusSurface",timeout=5000)
 except Exception:
  print('HISTORY FAILURE',page.evaluate('()=>({state:history.state,length:history.length,dialogs:[...document.querySelectorAll("dialog[open]")].map(x=>x.id),url:location.href})'),flush=True);raise

def contrast(page):
 # Actual computed semantic roles, including historical pressed surfaces.
 return page.evaluate('''()=>{const s=getComputedStyle(document.documentElement),read=k=>s.getPropertyValue('--'+k).trim();function L(c){if(c.length===4)c='#'+c.slice(1).split('').map(x=>x+x).join('');return [1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0)} const pairs=[['ink','surface'],['muted','surface'],['ink','surface-card'],['muted','surface-card'],['muted','surface-low'],['warn','surface-card'],['warn','surface-low'],['warn','surface-high'],['primary','surface-low'],['on-primary','primary'],['on-primary-container','primary-container'],['on-secondary-container','secondary-container'],['on-tertiary-container','tertiary-container'],['on-warning','warning-container'],['on-error','error-container'],['on-error','surface-high']];return pairs.map(([a,b])=>{let x=L(read(a)),y=L(read(b));return {pair:a+'/'+b,ratio:(Math.max(x,y)+.05)/(Math.min(x,y)+.05)}})}''')

def check_fit(page):
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),page.viewport_size
 for sel in ('#vehicleSelect','#laneSelect','#themeToggle','#settingsOpen','#refresh','.wait-cell'):
  for b in page.locator(sel).all():
   box=b.bounding_box();assert box and box['height']>=47.5 and box['width']>=47.5,(sel,box,page.viewport_size)

def actual_media(page,source_url,candidate,crossing,direction,alternate=False):
 result={'target':'candidate' if candidate else 'baseline','crossing':crossing,'direction':direction,'alternate':alternate,'playback':'unverified'}
 try:
  page.goto(source_url,wait_until='domcontentloaded',timeout=15000);ready(page)
  choose(page,crossing,direction)
  if candidate:page.locator('#cameraViewer').click()
  else:
   page.locator('#cameraViewer').click();page.locator(f'button[data-camera="{crossing}"]').click()
  if alternate:page.locator('button[data-view="1"]').click()
  result['provider_url']=page.locator('#cameraFrame').get_attribute('src')
  end=time.monotonic()+12;times={};clicked=False
  while time.monotonic()<end:
   for frame in page.frames[1:]:
    try:
     for i,v in enumerate(frame.locator('video').all()):
      state=v.evaluate('(v)=>({ready:v.readyState,time:v.currentTime,paused:v.paused,width:v.videoWidth})',timeout=700)
      key=(frame.url,i);prev=times.get(key);times[key]=state['time']
      if state['ready']>=2 and state['width']>0 and not state['paused'] and prev is not None and state['time']>prev+.05:result['playback']='observed';break
     if result['playback']=='observed':break
     if not clicked:
      play=frame.get_by_role('button',name=re.compile(r'^(play|play video|resume)$',re.I)).first
      if not play.is_visible():play=frame.locator('button[aria-label*="Play" i], .vjs-big-play-button, .jw-icon-playback').first
      if play.is_visible():play.click(timeout=1500);clicked=True
    except Exception:pass
   if result['playback']=='observed':break
   page.wait_for_timeout(500)
  result['play_control_clicked']=clicked
 except Exception as e:result['error']=type(e).__name__
 finally:page.close()
 print('MEDIA',json.dumps(result),flush=True);return result

def main():
 with tempfile.TemporaryDirectory() as td:
  tmp=Path(td);base=tmp/'base-source';base.mkdir();cand=tmp/'candidate-source'
  archive=subprocess.check_output(['git','archive',BASE],cwd=ROOT)
  subprocess.run(['tar','-x','-C',str(base)],input=archive,check=True)
  shutil.copytree(ROOT,cand,ignore=shutil.ignore_patterns('.git','qa-artifacts','site','__pycache__'))
  fixture=snapshot();stage(base,tmp/'baseline',fixture);stage(cand,tmp/'candidate',fixture)
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=td));threading.Thread(target=server.serve_forever,daemon=True).start()
  origin=f'http://127.0.0.1:{server.server_port}/';url=origin+'candidate/';baseline=origin+'baseline/'
  evidence={'baseline':BASE,'checks':[],'contrast':{},'tasks':{},'media':[]}
  try:
   with sync_playwright() as p:
    exe=next((shutil.which(x) for x in ('google-chrome','chromium','chromium-browser') if shutil.which(x)),None)
    browser=p.chromium.launch(executable_path=exe,args=['--no-sandbox'])
    # Identical fixture; actual baseline, same server, separate preference contexts.
    for label,addr in [('baseline',baseline),('candidate',url)]:
     ctx=browser.new_context(viewport={'width':390,'height':844},color_scheme='light')
     ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin) else r.fulfill(status=200,content_type='text/html',body='<p>Media fixture</p>'))
     page=ctx.new_page();page.goto(addr,wait_until='domcontentloaded');ready(page)
     height=page.evaluate('document.documentElement.scrollHeight')
     choose(page,'tunnel','ca');page.locator('#cameraViewer').click();actions=2
     if label=='baseline':page.locator('button[data-camera="tunnel"]').click();actions+=1
     expect(page.locator('#cameraDialog')).to_be_visible()
     evidence['tasks'][label]={'camera_actions':actions,'document_height_390':height}
     ctx.close()
    assert evidence['tasks']['candidate']['camera_actions']<evidence['tasks']['baseline']['camera_actions']
    ctx=browser.new_context(viewport={'width':390,'height':844},color_scheme='light');errors=[];responses={};external=[];snapshot_requests=[];state={'fixture':fixture,'fail':False}
    def route(r):
     u=r.request.url
     if u.startswith(url+'data/live.json'):
      snapshot_requests.append(u)
      if state['fail']:r.fulfill(status=503,body='unavailable')
      else:r.fulfill(status=200,content_type='application/json',body=json.dumps(state['fixture']))
     elif u.startswith(origin):r.continue_()
     elif urlparse(u).hostname in ('iframe.dacast.com','ambassador.solutionspal.com'):
      external.append(u);r.fulfill(status=200,content_type='text/html',body='<p>Media fixture</p>')
     else:raise AssertionError('Unexpected external request '+u)
    ctx.route('**/*',route);page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('response',lambda r:responses.update({urlparse(r.url).path:(r.status,r.headers.get('content-type',''))}) if r.url.startswith(origin) else None)
    page.goto(url,wait_until='domcontentloaded');ready(page)
    for asset in ('dashboard.js','decision.js','modules/observations.mjs','modules/presentation.mjs','modules/media.mjs'):
     status,mime=responses['/candidate/'+asset];assert status==200 and 'javascript' in mime,(asset,status,mime)
    assert not external,'media loaded without action'
    expect(page.locator('#vehicleSelect')).to_have_value('passenger');expect(page.locator('#laneSelect')).to_have_value('nexus')
    assert page.evaluate("document.querySelector('#availabilityPanel').compareDocumentPosition(document.querySelector('.comparison')) & Node.DOCUMENT_POSITION_FOLLOWING")
    for theme in ('light','dark'):
     if theme=='dark':page.locator('#themeToggle').click()
     evidence['contrast'][theme]=contrast(page);assert all(x['ratio']>=4.5 for x in evidence['contrast'][theme]),evidence['contrast'][theme]
     for width in (320,360,390,430,600,840,1024,1440):
      page.set_viewport_size({'width':width,'height':844});check_fit(page)
      if width in (320,390,1024):page.screenshot(path=str(OUT/f'm3-{width}-{theme}.png'),full_page=True)
    page.set_viewport_size({'width':390,'height':844});page.locator('#settingsOpen').click();page.locator('#sortToggle').click();page.locator('[data-sort="ca"]').click();expect(page.locator('#sortToggle')).to_be_focused();page.locator('#settingsClose').click();back(page,None)
    expect(page.locator('#settingsOpen')).to_be_focused();page.reload(wait_until='domcontentloaded');ready(page);expect(page.locator('html')).to_have_attribute('data-theme','dark');expect(page.locator('#sortToggle')).to_contain_text('Lowest Canada wait')
    new=ctx.new_page();new.goto(url,wait_until='domcontentloaded');ready(new);expect(new.locator('html')).to_have_attribute('data-theme','dark');expect(new.locator('#sortToggle')).to_contain_text('Lowest Canada wait');new.close();page.bring_to_front()
    for crossing in ('tunnel','ambassador','gordie'):
     for direction in ('ca','us'):
      print('HANDOFF',crossing,direction,flush=True)
      choose(page,crossing,direction)
      if crossing=='gordie':expect(page.locator('#cameraUnavailable')).to_be_visible();expect(page.locator('#cameraViewer')).to_be_hidden()
      else:
       count=len(external);page.locator('#cameraViewer').click();expect(page.locator('#cameraDialog')).to_be_visible();expect(page.locator('#cameraSubtitle')).to_contain_text('Into Canada' if direction=='ca' else 'Into USA')
       src=page.locator('#cameraFrame').get_attribute('src');assert src and src.startswith('https://')
       if crossing=='ambassador':
        assert src.endswith('cam1.html' if direction=='ca' else 'cam2.html')
        frame=page.locator('#cameraFrame');zoom=page.locator('#cameraZoomSurface')
        expect(page.locator('[data-scale="2"]')).to_have_attribute('aria-pressed','true')
        page.wait_for_function("""()=>{const f=document.querySelector('#cameraFrame'),s=document.querySelector('#cameraStage'),m=new DOMMatrix(getComputedStyle(f).transform);return m.a===2&&Math.abs(m.e-Math.max(0,(2*f.offsetWidth-s.clientWidth)/2)*.20)<1&&Math.abs(m.f-Math.max(0,(2*f.offsetHeight-s.clientHeight)/2)*.50)<1}""")
        before=frame.evaluate('el=>el.style.transform')
        page.locator('[data-pan="left"]').click();assert frame.evaluate('el=>el.style.transform')!=before
        page.locator('[data-scale="4"]').click();expect(page.locator('[data-scale="4"]')).to_have_attribute('aria-pressed','true')
        page.locator('[data-scale="1"]').click();expect(zoom).to_have_attribute('aria-label','Enter to zoom bridge camera to 2 times')
        expect(page.locator('#cameraZoomHint')).to_have_text('Tap to zoom 2×')
        zoom.focus();page.keyboard.press('Enter');expect(page.locator('[data-scale="2"]')).to_have_attribute('aria-pressed','true')
        page.locator('#cameraRetry').click();expect(page.locator('[data-scale="2"]')).to_have_attribute('aria-pressed','true')
       elif direction=='ca':page.locator('[data-view="1"]').click();assert page.locator('#cameraFrame').get_attribute('src').endswith('5408b5c3-f8d1-f34b-a18a-9943047905b6')
       page.locator('#closeCamera').click();back(page,'detail');expect(page.locator('#cameraDialog')).not_to_be_visible();assert page.locator('#cameraFrame').get_attribute('src') is None;expect(page.locator('#cameraViewer')).to_be_focused()
      page.locator('#detailClose').click();back(page,None);expect(page.locator(f'button[data-crossing="{crossing}"][data-direction="{direction}"]')).to_be_focused()
    evidence['checks'].append('six contextual media capability cases, both bridge 2x defaults and unchanged normalized framing, manual 4x, Fit/keyboard toggle, reload, teardown, focus, alternate view and non-drag pan')
    choose(page,'tunnel','ca');page.set_viewport_size({'width':1024,'height':844});expect(page.locator('#detailDialog')).to_have_attribute('data-pane','true');expect(page.locator('.comparison')).to_be_visible();assert page.locator('#detailDialog').evaluate('el=>!el.matches(":modal")');page.screenshot(path=str(OUT/'m3-expanded-detail.png'),full_page=True)
    page.set_viewport_size({'width':390,'height':844});expect(page.locator('#detailDialog')).to_have_attribute('data-pane','false');assert page.locator('#detailDialog').evaluate('el=>el.matches(":modal")');page.go_back(wait_until='domcontentloaded');expect(page.locator('#detailDialog')).not_to_be_visible()
    page.locator('#sourceDetails').click();expect(page.locator('#sourceDialog')).to_be_visible();expect(page.locator('#settingsDialog')).not_to_be_visible();page.locator('#sourceClose').click();back(page,None);expect(page.locator('#sourceDetails')).to_be_focused()
    page.locator('#settingsOpen').click();page.locator('[data-theme-choice="system"]').click();assert page.evaluate("localStorage.getItem('nexus-theme')===null");page.locator('#pauseUpdates').click();expect(page.locator('#pauseUpdates')).to_have_attribute('aria-pressed','true');page.locator('#settingsClose').click();back(page,None)
    # Degraded and long historical pair; no ranked historical values.
    from datetime import datetime,timedelta,timezone
    old=(datetime.now(timezone.utc)-timedelta(minutes=40)).isoformat();degraded=json.loads(json.dumps(fixture))
    for direction in ('ca','us'):
     for port in degraded['directions'][direction].values():
      for lane in ('standard','nexus'):
       if isinstance(port.get(lane),dict):port[lane]['observation_at']=old;port[lane]['minutes']=123
    state['fixture']=degraded;page.locator('#refresh').click();expect(page.locator('#coverageTitle')).to_have_text('No comparable current waits');expect(page.locator('#sortStatus')).to_contain_text('Sorting paused');expect(page.locator('.pair-stacked').first).to_be_visible();page.screenshot(path=str(OUT/'m3-historical.png'),full_page=True)
    page.set_viewport_size({'width':320,'height':844});page.add_style_tag(content='html{font-size:32px!important}*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}');page.evaluate("window.dispatchEvent(new Event('resize'))");check_fit(page);page.screenshot(path=str(OUT/'m3-320-200-text-spacing.png'),full_page=True)
    page.set_viewport_size({'width':840,'height':360});check_fit(page)
    state['fail']=True;page.locator('#refresh').click();expect(page.locator('#summary')).to_contain_text('Snapshot fetch failed');expect(page.locator('.wait-cell')).to_have_count(6)
    assert not errors,errors
    evidence['checks']+=['HTTP module graph','preference reload/new tab/system reset','adaptive pane and Back','source health and focus','historical 3-digit reflow','text spacing and 200%','failure retention','48px primary controls and contrast roles']
    ctx.close()
    if os.environ.get('NEXUS_REUSE_PROVIDER_EVIDENCE') == '1':
     evidence['media_reuse']={'run':'47034225889','scope':'unchanged provider integration; live probe not repeated for D1-D3'}
     print('Provider playback evidence reused; no new upstream requests in this isolated run.')
    else:
     # Actual provider A/B, no fixture interception. Compare same HTTP origin to isolate UI changes.
     for crossing,direction,alternate in [('tunnel','ca',False),('tunnel','us',False),('ambassador','ca',False),('ambassador','us',False),('tunnel','ca',True)]:
      results=[]
      for candidate,addr in [(False,baseline),(True,url)]:
       context=browser.new_context(viewport={'width':390,'height':844});result=actual_media(context.new_page(),addr,candidate,crossing,direction,alternate);context.close();results.append(result)
      evidence['media']+=results
      assert results[0].get('provider_url') and results[0].get('provider_url')==results[1].get('provider_url'),results
      assert not(results[0]['playback']=='observed' and results[1]['playback']!='observed'),'Candidate media regression: '+json.dumps(results)
    browser.close()
  finally:
   server.shutdown();server.server_close();(OUT/'m3-acceptance.json').write_text(json.dumps(evidence,indent=2)+'\n')
  print('PASS U0-U5 actual origin acceptance',json.dumps(evidence),flush=True)
if __name__=='__main__':main()
