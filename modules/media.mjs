// Direct contextual camera controller adapted from the verified Classic media lifecycle.
  const CAMERAS={
    tunnel:{
      us:[['Windsor inspection','https://iframe.dacast.com/live/8b2b630f-b7c1-262d-f343-118f510224a0/4aea1c45-d402-3690-afae-fe635942da82']],
      ca:[['Detroit inspection','https://iframe.dacast.com/live/8b2b630f-b7c1-262d-f343-118f510224a0/794566d4-a75e-3cd1-6f95-2d60e54f2fdb'],['Randolph Street','https://iframe.dacast.com/live/8b2b630f-b7c1-262d-f343-118f510224a0/5408b5c3-f8d1-f34b-a18a-9943047905b6']]
    },
    ambassador:{
      us:[['Into USA','https://ambassador.solutionspal.com/cams/cam2.html']],
      ca:[['Into Canada','https://ambassador.solutionspal.com/cams/cam1.html']]
    }
  };
  const OFFICIAL={tunnel:'https://www.dwtunnel.com/',ambassador:{us:'https://www.ambassadorbridge.com/into-the-united-states/',ca:'https://www.ambassadorbridge.com/into-canada/'}};
const LABELS={ambassador:'Ambassador Bridge',tunnel:'Detroit–Windsor Tunnel'};
const BRIDGE_DEFAULT_ZOOM=2;
const BRIDGE_DEFAULT_FRAMING={left:.20,up:.50};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function createCamera({document,window,onOpen,onClose}){
 const $=id=>document.getElementById(id);let direction='ca',camera=null,backdropPressed=false,focusBeforeCamera=null;
 const bridgeZoom={scale:1,x:0,y:0,pointer:null};
 const requestAnimationFrame=window.requestAnimationFrame.bind(window);
 function pan(dir){if(bridgeZoom.scale<=1)return;const delta=40;if(dir==='left')bridgeZoom.x+=delta;if(dir==='right')bridgeZoom.x-=delta;if(dir==='up')bridgeZoom.y+=delta;if(dir==='down')bridgeZoom.y-=delta;applyBridgeZoom();}
  function bridgePanLimits(){
    const f=$('cameraFrame'),stage=$('cameraStage');
    return {x:Math.max(0,(f.offsetWidth*bridgeZoom.scale-stage.clientWidth)/2),
      y:Math.max(0,(f.offsetHeight*bridgeZoom.scale-stage.clientHeight)/2)};
  }
  function applyBridgeZoom(){
    if(camera?.id!=='ambassador')return;
    const lim=bridgePanLimits();
    bridgeZoom.x=Math.max(-lim.x,Math.min(lim.x,bridgeZoom.x));
    bridgeZoom.y=Math.max(-lim.y,Math.min(lim.y,bridgeZoom.y));
    const scale=bridgeZoom.scale;
    $('cameraFrame').style.transform=scale===1?'':'translate('+bridgeZoom.x+'px, '+bridgeZoom.y+'px) scale('+scale+')';
    const surface=$('cameraZoomSurface');
    surface.setAttribute('aria-pressed',String(scale>1));
    surface.setAttribute('aria-label',scale>1?'Pan bridge camera with arrow keys; Enter to fit':'Enter to zoom bridge camera to '+BRIDGE_DEFAULT_ZOOM+' times');
    $('cameraZoomHint').textContent=scale>1?'Drag to pan · Tap to fit':'Tap to zoom '+BRIDGE_DEFAULT_ZOOM+'×';
    $('cameraZoomControls').querySelectorAll('button').forEach(b=>
      b.setAttribute('aria-pressed',String(Number(b.dataset.scale)===scale)));
  }
  function setBridgeScale(scale){
    if(camera?.id!=='ambassador'||![1,2,3,4].includes(scale))return;
    bridgeZoom.scale=scale;bridgeZoom.pointer=null;
    const lim=bridgePanLimits();
    bridgeZoom.x=scale===1?0:lim.x*BRIDGE_DEFAULT_FRAMING.left;
    bridgeZoom.y=scale===1?0:lim.y*BRIDGE_DEFAULT_FRAMING.up;
    applyBridgeZoom();
  }
  function resetCameraFrame(){
    let frame=$('cameraFrame');
    // Destroy the child browsing context, including any provider-created history.
    // Do not navigate an existing iframe to about:blank: that adds joint history.
    if(frame.hasAttribute('src')){
      const clean=frame.cloneNode(false);
      clean.removeAttribute('src');clean.hidden=true;clean.style.transform='';
      frame.replaceWith(clean);frame=clean;
    }
    frame.hidden=true;frame.style.transform='';
    bridgeZoom.scale=1;bridgeZoom.x=0;bridgeZoom.y=0;bridgeZoom.pointer=null;
    $('cameraZoomSurface').hidden=true;
    $('cameraZoomSurface').classList.remove('is-dragging');
    $('cameraZoomControls').hidden=true;
  }
  function closeCamera(fromHistory=false){
    resetCameraFrame();
    camera=null;backdropPressed=false;
    if($('cameraDialog').open){$('cameraDialog').close();onClose(fromHistory);}
  }
  function openCamera(id,dir,trigger){
    if(id==='gordie'||!CAMERAS[id])return;
    if(camera)return;
    direction=dir;
    focusBeforeCamera=trigger||document.activeElement||null;
    camera={id,index:0};
    $('cameraTitle').textContent=LABELS[id]+' camera';
    $('cameraSubtitle').textContent=(direction==='us'?'Into USA · CBP':'Into Canada · CBSA')+' · official camera';
    $('officialCamera').href=id==='tunnel'?OFFICIAL.tunnel:OFFICIAL.ambassador[direction];
    $('cameraDialog').showModal();
    $('cameraTitle').focus();
    onOpen();switchView(0);
  }
  function switchView(index){
    if(!camera)return;
    const views=CAMERAS[camera.id][direction],view=views?.[index];
    if(!view)return;
    camera.index=index;resetCameraFrame();
    const frame=$('cameraFrame');
    $('cameraNotice').hidden=false;
    $('cameraNotice').textContent='Choose Play if needed. Video availability depends on the operator.';
    $('cameraViewChoices').hidden=views.length<=1;
    $('cameraViewChoices').innerHTML=views.map((v,i)=>
      '<button type="button" data-view="'+i+'" aria-pressed="'+String(i===index)+'">'+esc(v[0])+'</button>').join('');
    $('cameraViewChoices').querySelectorAll('button').forEach(b=>
      b.addEventListener('click',()=>{const i=Number(b.dataset.view);switchView(i);$('cameraViewChoices').querySelector('[data-view="'+i+'"]')?.focus();}));
    frame.src=view[1];frame.hidden=false;
    const isBridge=camera.id==='ambassador';
    $('cameraZoomSurface').hidden=!isBridge;
    $('cameraZoomControls').hidden=!isBridge;
    if(isBridge){
      setBridgeScale(BRIDGE_DEFAULT_ZOOM);
      const expectedCamera=camera, expectedIndex=index;
      requestAnimationFrame(()=>{
        if(camera===expectedCamera&&camera.index===expectedIndex&&$('cameraDialog').open)
          setBridgeScale(BRIDGE_DEFAULT_ZOOM);
      });
    }
  }
  const cameraZoomSurface=$('cameraZoomSurface');
  cameraZoomSurface.addEventListener('pointerdown',e=>{
    if(camera?.id!=='ambassador'||e.button!==0)return;
    bridgeZoom.pointer={id:e.pointerId,x:e.clientX,y:e.clientY,
      startX:bridgeZoom.x,startY:bridgeZoom.y,moved:false};
    cameraZoomSurface.setPointerCapture(e.pointerId);
  });
  cameraZoomSurface.addEventListener('pointermove',e=>{
    const p=bridgeZoom.pointer;
    if(!p||p.id!==e.pointerId||camera?.id!=='ambassador'||bridgeZoom.scale<=1)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    if(Math.hypot(dx,dy)>6)p.moved=true;
    if(p.moved){
      bridgeZoom.x=p.startX+dx;bridgeZoom.y=p.startY+dy;
      cameraZoomSurface.classList.add('is-dragging');applyBridgeZoom();
    }
  });
  cameraZoomSurface.addEventListener('pointerup',e=>{
    const p=bridgeZoom.pointer;
    if(!p||p.id!==e.pointerId)return;
    if(!p.moved)setBridgeScale(bridgeZoom.scale===1?BRIDGE_DEFAULT_ZOOM:1);
    bridgeZoom.pointer=null;cameraZoomSurface.classList.remove('is-dragging');
    if(cameraZoomSurface.hasPointerCapture(e.pointerId))
      cameraZoomSurface.releasePointerCapture(e.pointerId);
  });
  cameraZoomSurface.addEventListener('pointercancel',()=>{
    bridgeZoom.pointer=null;cameraZoomSurface.classList.remove('is-dragging');
  });
  cameraZoomSurface.addEventListener('keydown',e=>{
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();pan(e.key.slice(5).toLowerCase());return;}
    if(e.key!=='Enter'&&e.key!==' ')return;
    e.preventDefault();
    setBridgeScale(bridgeZoom.scale===1?BRIDGE_DEFAULT_ZOOM:1);
  });
  $('cameraZoomControls').querySelectorAll('button').forEach(b=>
    b.addEventListener('click',()=>setBridgeScale(Number(b.dataset.scale))));
  window.addEventListener('resize',()=>{if(camera?.id==='ambassador')applyBridgeZoom()});
  const cameraDialog=$('cameraDialog');
  function outsideDialog(e){
    const r=cameraDialog.getBoundingClientRect();
    return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;
  }
  cameraDialog.addEventListener('pointerdown',e=>{
    backdropPressed=e.target===cameraDialog&&outsideDialog(e);
  });
  cameraDialog.addEventListener('pointerup',e=>{
    const dismiss=backdropPressed&&e.target===cameraDialog&&outsideDialog(e);
    backdropPressed=false;
    if(dismiss)closeCamera();
  });
  cameraDialog.addEventListener('pointercancel',()=>{backdropPressed=false});
  cameraDialog.addEventListener('cancel',e=>{e.preventDefault();closeCamera()});
  cameraDialog.addEventListener('close',()=>{
    resetCameraFrame();camera=null;backdropPressed=false;
    if(focusBeforeCamera&&typeof focusBeforeCamera.focus==='function'&&focusBeforeCamera.isConnected!==false)
      focusBeforeCamera.focus({preventScroll:true});
    focusBeforeCamera=null;
  });
 $('closeCamera').addEventListener('click',()=>closeCamera());
 $('cameraRetry').addEventListener('click',()=>{if(camera)switchView(camera.index)});
 $('cameraZoomControls').querySelectorAll('[data-pan]').forEach(b=>b.addEventListener('click',()=>pan(b.dataset.pan)));
 window.addEventListener('pagehide',()=>{if(camera)closeCamera(true)});
 return {open:openCamera,close:closeCamera,isOpen:()=>!!camera};
}
