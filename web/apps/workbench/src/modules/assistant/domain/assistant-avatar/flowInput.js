import { HERO_MAX_DPR } from "./flowAppearance.ts";

// Only attach while the animated rail owns this canvas. Nothing is dispatched to the workbench.
export function observeInput(canvas, actor) {
  const face = canvas.closest(".dokod-muse-avatar-btn") || canvas.parentElement;
  const profile = canvas.closest(".dokod-muse-profile") || face;
  const controls = "button,a,input,textarea,[role=button],[role=dialog],[contenteditable],.chat-dock";
  const ac = new AbortController();
  const on = (node, name, fn, capture = false) => node.addEventListener(name, fn, {signal:ac.signal, capture});
  let hold, blockUntil = 0, brush, lastStroke = -3000, lastLimb = -3000, lastPart, doors = 0, pats = 0;
  const now = () => performance.now();
  const point = e => {
    const r = canvas.getBoundingClientRect();
    return {x:(e.clientX-r.x-r.width/2)*286/r.width, y:(e.clientY-r.y-r.height/2)*172/r.height};
  };
  const limit = (v,m) => Math.max(-m, Math.min(m,v));
  function hit({x,y}) {
    const h=actor.hits;
    const d=(q,u=0)=>q?Math.hypot(q[0]-x,q[1]+u-y):Infinity;
    if(!h?.head) return Math.hypot(x+Number(actor.full)*10,y+6)<32 ? "head" : "";
    const ear=d(h.earL,3)<d(h.earR,3)?"earL":"earR";
    if(d(h[ear],3)<(actor.full?8.5:10.5)) return ear;
    return Math.hypot((h.head[0]-x)/67,(h.head[1]-y)/57)<(actor.full?.46:.52) ? "head":"";
  }
  function greet(key) {
    if(++pats%6===0) {
      key=actor.painted?"B146":pats%12===0?"B145":pats%18===0?"A149":"B144";
      actor.painted=false;
    }
    actor.react(key);
  }
  function limb(part,t) {
    if(t-lastLimb<320) return;
    lastLimb=t;
    greet(part==="earL"?"A094":"A095");
  }
  function trace(p,t) {
    if(!brush||t-brush.at>440||t-brush.start>1600)
      brush={at:t,start:t,x:p.x,last:p.x,dir:0,path:0,turns:0};
    const b=brush,dx=p.x-b.last;
    if(Math.abs(dx)<.7)return;
    b.at=t;b.path+=Math.abs(dx);b.last=p.x;
    const delta=p.x-b.x;
    if(!b.dir&&Math.abs(delta)>7)b.dir=Math.sign(delta);
    if(!b.dir)return;
    if(b.dir*delta>=0)b.x=p.x;
    else if(Math.abs(delta)>8){b.turns++;b.x=p.x;b.dir*=-1;}
    const speed=b.path*1000/Math.max(90,t-b.start);
    if(b.turns>=2&&b.path>54&&speed>250&&t-lastStroke>1480) {
      lastStroke=t;brush=null;actor.react(speed>660?"B018":"B017");
    } else if(b.turns&&b.path>36&&speed<=250&&t-lastStroke>2150&&t-lastLimb>540) {
      lastStroke=t;brush=null;greet("B016");
    }
  }
  let claimed=null;
  on(window,"click",e=>{
    const press=claimed;
    claimed=null;
    if(!press||!e.detail||e.target!==press.target||e.pointerId!=null&&e.pointerId!==press.id)return;
    e.stopImmediatePropagation();
    e.preventDefault();
  },true);
  function inRecallZone(e) {
    const target = e.target instanceof Element ? e.target : e.target?.parentElement;
    if (!target || !profile.contains(target) || target.closest(".dokod-muse-pill-bar")) return false;
    const pillBar = profile.querySelector(".dokod-muse-pill-bar");
    if (pillBar && e.clientY >= pillBar.getBoundingClientRect().top) return false;
    return face.contains(target) || !target.closest(controls + ",select,label,[role=link],[role=switch],[role=menuitem],[role=tab],[draggable=true]");
  }
  const interactive =
    controls +
    ",select,option,label,summary,audio,video," +
    "[role=link],[role=switch],[role=checkbox],[role=radio]," +
    "[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=tab]," +
    "[role=tablist],[role=menu],[role=listbox],[role=combobox],[role=slider],[role=spinbutton]," +
    "[role=treeitem],[role=gridcell],[role=row],[role=alertdialog]," +
    "[tabindex]:not([tabindex='-1']),[draggable=true]," +
    ".chat-input-shell,.dokod-navigation-item,.dokod-router-conversation-bar__tabs," +
    ".dokod-router-conversation-tab__trigger,.dokod-assistant-tasks-pane";
  function isInteractiveTarget(target) {
    if (!target) return false;
    if (target.closest(interactive)) return true;
    let el = target;
    while (el && el !== document.body && el !== document.documentElement) {
      if (getComputedStyle(el).cursor === "pointer") return true;
      el = el.parentElement;
    }
    return false;
  }
  on(window,"pointerdown",e=>{
    claimed=null;
    if(actor.playing) {
      if(e.isPrimary&&e.button===0&&actor.onHomePage&&inRecallZone(e)){
        actor.selecting=false;
        claimed={target:e.target,id:e.pointerId};
        if(!actor.returning)actor.recall();
        e.preventDefault();e.stopImmediatePropagation();
        return;
      }
      const target=e.target instanceof Element?e.target:e.target?.parentElement;
      const busy=isInteractiveTarget(target);
      actor.selecting=busy;
      if(e.isPrimary&&e.button===0&&actor.stage&&!actor.returning&&!busy){
        actor.play?.toggleRest();
      }
      return;
    }
    if(e.button!==0||!e.isPrimary||!actor.free||!profile.contains(e.target))return;
    const p=point(e),part=hit(p), inside=face.contains(e.target);
    if(!inside&&(!part||e.target.closest(controls)))return;
    if(!inside)e.preventDefault();
    blockUntil=0;brush=null;
    const h=hold={id:e.pointerId,from:p.x,atY:p.y,x:limit(p.x,61),y:limit(p.y,15),part};
    if(part&&part!=="head")limb(part,now());
    // Play the contact on pointerdown, before the native settings click.
    else if(part==="head")actor.react("B012",{start:.25});
    h.timer=setTimeout(()=>{
      if(h!==hold||!actor.free)return;
      h.gate=++doors%6===0&&actor.full?"A150":"A104";
      try{face.setPointerCapture(h.id);}catch{/* capture has ended */}
      actor.react(h.gate,{start:.42,stop:2.95,hold:true,dx:h.x,dy:h.y});
    },420);
  }, true);
  on(window,"pointermove",e=>{
    actor.pointer={x:e.clientX,y:e.clientY,in:true};
    if(hold && e.pointerId===hold.id) {
      const p=point(e), h=hold;
      h.x=limit(p.x,61); h.y=limit(p.y,15);
      if(h.gate) {
        if(actor.gesture?.key===h.gate)Object.assign(actor.gesture,{dx:h.x,dy:h.y});
      } else if(h.part==="head"&&Math.abs(p.x-h.from)>7&&Math.abs(p.y-h.atY)<15){
        const side=Math.sign(p.x-h.from);
        if(!h.rub){clearTimeout(h.timer);h.rub=true;actor.react("B004");}
        else if(side!==h.side&&!h.nudge){h.nudge=true;actor.react("A098",{dx:p.x});}
        h.side=side;
      }
    }
  });
  on(profile,"pointermove",e=>{
    if(e.buttons||hold||!actor.free||e.pointerType==="touch"||actor.gesture?.hold)return;
    // The question lies next to an ear. Pointing at it does not touch the cat.
    if(e.target.closest?.(".dokod-doko-bubble")){brush=null;lastPart="";return;}
    const p=point(e),part=hit(p),t=now();
    if(part==="head")trace(p,t);
    else if(part&&part!==lastPart&&!actor.gesture)limb(part,t);
    lastPart=part;
  });
  on(profile,"pointerleave",()=>{brush=null;lastPart="";});
  on(document,"pointerleave",()=>{actor.pointer.in=false;});
  function release(e,cancel=false) {
    actor.selecting=false;
    if(!hold||e&&hold.id!==e.pointerId)return;
    const h=hold;hold=null;
    clearTimeout(h.timer);
    if(face.hasPointerCapture(h.id))face.releasePointerCapture(h.id);
    if(cancel||h.gate||h.rub||h.part&&h.part!=="head")blockUntil=now()+450;
    if(cancel||!actor.free){actor.gesture=null;return;}
    if(h.gate&&actor.gesture?.key===h.gate) {
      actor.gesture.releaseAt=Math.max(h.gate==="A150"?2.60:2.15,actor.now-actor.gesture.at);
    }
  }
  on(window,"pointerup",e=>release(e),true);
  on(window,"pointercancel",e=>{claimed=null;release(e,true);},true);
  on(face,"click",e=>{
    if(e.detail&&now()<blockUntil){e.stopImmediatePropagation();e.preventDefault();blockUntil=0;}
  },true);
  on(window,"keydown",e=>{
    if(e.key!=="Escape"||e.isComposing||e.keyCode===229)return;
    if(hold){release(null,true);e.preventDefault();e.stopPropagation();}
  },true);
  // Give rename, input methods, popovers and dialog dismissal the first Escape.
  on(window,"keydown",e=>{
    if(!actor.playing || actor.returning || !actor.onHomePage || e.key!=="Escape" || e.defaultPrevented ||
        e.isComposing || e.keyCode===229)return;
    const overlays=document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"]');
    if([...overlays].some(node=>!node.closest('[inert],[aria-hidden=true]') && node.getClientRects().length))return;
    actor.recallFromEscape();e.preventDefault();
  });
  on(window,"blur",()=>{claimed=null;drag(false);release(null,true);actor.pointer.in=false;actor.selecting=false;});
  on(document,"input",e=>{
    if(!e.target.closest?.('.chat-input-shell,[contenteditable=true].chat-draft'))return;
    actor.wake();
    if(actor.now-actor.typed>1.1)actor.writing=actor.now;
    actor.typed=actor.now;
    actor.gesture=null;
  },true);
  function drag(inside){
    if(actor.dragging===inside)return;
    actor.wake();
    actor.dragging=inside;
  }
  function trackFile(e){
    const inside=!!e.dataTransfer?.types.includes("Files")&&
      !!e.target.closest?.(".chat-input-shell,.chat-dock");
    if(inside&&!actor.dragging){
      actor.gesture=null;
    }
    drag(inside);
  }
  on(document,"dragenter",trackFile,true);
  on(document,"dragover",trackFile,true);
  on(document,"dragleave",e=>{
    if(!e.relatedTarget?.closest?.(".chat-input-shell,.chat-dock"))drag(false);
  },true);
  for(const event of ["drop","dragend","visibilitychange"])on(document,event,()=>drag(false),true);
  return ()=>{release(null,true);ac.abort();};
}

// The V30 layer is inert and only exists between explicit play and landing.
export function playFrame(actor, canvas, dt, dark, together, folding) {
  const {door}=actor;
  const box=canvas.getBoundingClientRect();
  if(box.width>0&&box.height>0){
    actor.homeX=box.x+box.width/2;
    actor.homeY=box.y+box.height/2+35;
  }
  const homeX=actor.homeX??box.x+box.width/2, homeY=actor.homeY??box.y+box.height/2+35;
  if(!actor.stage){
    const stage=actor.stage=document.createElement("canvas");
    stage.setAttribute("aria-hidden","true");
    stage.setAttribute("data-doko-play","");
    Object.assign(stage.style,{position:"fixed",top:"0",left:"0",pointerEvents:"none",zIndex:"var(--z-popover, 50)"});
    document.body.append(stage);
    actor.play.start(homeX+door.x,homeY+door.y);actor.returning=false;
    dt=.016;
  }
  if(!together&&!actor.returning){actor.play.recall();actor.returning=true;}
  const stage=actor.stage, width=window.innerWidth,height=window.innerHeight;
  const scale=Math.min(HERO_MAX_DPR,window.devicePixelRatio||1);
  const g=stage.getContext("2d",{willReadFrequently:true});
  g.setTransform(scale,0,0,scale,0,0);
  const p=actor.pointer;
  const rect=document.querySelector(".chat-input-shell")?.getBoundingClientRect();
  const avoid=actor.selecting||actor.now-actor.typed<.63||!!(rect&&p.y>rect.top-11&&p.x>=rect.left-10&&p.x<=rect.right+10);
  const landed=actor.play.draw(g,dt,{...p,prepare:prepareStage,width,height,homeX:homeX+door.x,homeY:homeY+door.y,
    dark,folding,form:actor.full?"full":"head",avoid,avoidRect:{top:rect?.top??height}});
  canvas.toggleAttribute("data-home-clear",!actor.returning&&actor.play.clearsHome(homeX,homeY-35));
  return landed;
}

// The rig and hit tests stay in viewport coordinates. Move the backing store
// by whole canvas pixels so that a stationary outline keeps its antialiasing.
function prepareStage(g,x,y,marks,target){
  const stage=g.canvas, scale=g.getTransform().a;
  // Include the extended tail, ears at the top of a jump and ground shadow.
  let left=x-159, right=x+159, top=y-169, bottom=y+85;
  if(target){
    const [tx,ty]=target;
    left=Math.min(left,tx-140);right=Math.max(right,tx+140);
    top=Math.min(top,ty-150);bottom=Math.max(bottom,ty+90);
  }
  for(const m of marks){
    const pad=m.r+2;
    left=Math.min(left,m.x-pad);right=Math.max(right,m.x+pad);
    top=Math.min(top,m.y-pad);bottom=Math.max(bottom,m.y+pad);
  }
  const dx=Math.floor(left*scale), dy=Math.floor(top*scale);
  // Round up in blocks so a ripple left behind doesn't resize the canvas every frame.
  const size=span=>Math.ceil((span*scale+1)/64)*64;
  const width=size(right-left), height=size(bottom-top);
  if(stage.width!==width||stage.height!==height){
    stage.width=width;stage.height=height;
  }
  stage.style.width=width/scale+"px";stage.style.height=height/scale+"px";
  stage.style.transform="translate3d("+dx/scale+"px,"+dy/scale+"px,0)";
  g.resetTransform();
  g.clearRect(0,0,width,height);
  g.setTransform(scale,0,0,scale,-dx,-dy);
}
