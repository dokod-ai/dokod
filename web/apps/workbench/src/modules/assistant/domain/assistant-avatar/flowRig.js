/**
 * doko character art from doko-flow.html. These Canvas colours belong to
 * the illustration and its props, independent of the workbench UI palette.
 * One rig per visible actor. Pose clocks are supplied by the host.
 */
import { CAT_COATS, legPaint, paintMarks, paintTorso, tailPaint } from "./catCoats.js";
import { lightPlay } from "./coatLight.js";
import { EYE_INK } from "./flowAppearance.ts";
import { Carriage, Picture, stepPose } from "./playGait.js";

export const clips = Object.freeze({
  B082: {"id":"sliders","duration":3.1,"tag":"B","animal":false},
  B020: {"id":"focus","duration":2.7,"tag":"B","animal":false},
  A007: {"id":"think","duration":2.95,"tag":"A","animal":false},
  N10: {"id":"listen","duration":3.2,"tag":"N","animal":false},
  N11: {"id":"wait","duration":3.5,"tag":"N","animal":false},
  N12: {"id":"answer","duration":2.7,"tag":"N","animal":false},
  N13: {"id":"finish","duration":4.0,"tag":"N","animal":false},
  B015: {"id":"alert","duration":2.1,"tag":"B","animal":false},
  B016: {"id":"pet","duration":2.3,"tag":"B","animal":false},
  B017: {"id":"excited","duration":2.3,"tag":"B","animal":false},
  B018: {"id":"surprise","duration":2.4,"tag":"B","animal":false},
  A005: {"id":"shy","duration":2.95,"tag":"A","animal":true},
  A009: {"id":"puzzled","duration":2.2,"tag":"A","animal":false},
  B024: {"id":"nervous","duration":2.4,"tag":"B","animal":false},
  B025: {"id":"proud","duration":1.4,"tag":"B","animal":false},
  B026: {"id":"joy","duration":2.85,"tag":"B","animal":false},
  B027: {"id":"sad","duration":1.65,"tag":"B","animal":false},
  B006: {"id":"smile","duration":2.5,"tag":"B","animal":false},
  B001: {"id":"home","duration":4.0,"tag":"B","animal":false},
  A084: {"id":"hello","duration":1.72,"tag":"A","animal":false},
  B007: {"id":"blink","duration":1.8,"tag":"B","animal":false},
  A085: {"id":"wink","duration":1.85,"tag":"A","animal":false},
  A086: {"id":"wide","duration":2.52,"tag":"A","animal":false},
  A087: {"id":"peekSide","duration":3.1,"tag":"A","animal":false},
  B008: {"id":"gaze","duration":3.6,"tag":"B","animal":false},
  A088: {"id":"notify","duration":1.92,"tag":"A","animal":false},
  A089: {"id":"hear","duration":2.5,"tag":"A","animal":false},
  A090: {"id":"doze","duration":3.6,"tag":"A","animal":false},
  A071: {"id":"typeIn","duration":1.6,"tag":"A","animal":false},
  A072: {"id":"typeHold","duration":2.2,"tag":"A","animal":false},
  A073: {"id":"typeEnd","duration":1.85,"tag":"A","animal":false},
  A049: {"id":"startWork","duration":4.3,"tag":"A","animal":false},
  A039: {"id":"begin","duration":1.64,"tag":"A","animal":false},
  B052: {"id":"accept","duration":1.14,"tag":"B","animal":false},
  A040: {"id":"sight","duration":1.6,"tag":"A","animal":false},
  A041: {"id":"pull","duration":2.2,"tag":"A","animal":false},
  B053: {"id":"fetch","duration":1.26,"tag":"B","animal":false},
  A042: {"id":"lid","duration":1.9,"tag":"A","animal":false},
  B054: {"id":"lid","duration":1.6,"tag":"B","animal":false},
  A030: {"id":"solo","duration":3.35,"tag":"A","animal":false},
  B044: {"id":"single","duration":3.5,"tag":"B","animal":false},
  B055: {"id":"type","duration":2.0,"tag":"B","animal":false},
  B056: {"id":"check","duration":1.88,"tag":"B","animal":false},
  A047: {"id":"reviewText","duration":3.12,"tag":"A","animal":false},
  A046: {"id":"existing","duration":2.73,"tag":"A","animal":false},
  B067: {"id":"failure","duration":3.05,"tag":"B","animal":false},
  B068: {"id":"cancel","duration":2.48,"tag":"B","animal":false},
  B069: {"id":"cancel-open","duration":2.69,"tag":"B","animal":false},
  B057: {"id":"give","duration":1.88,"tag":"B","animal":false},
  B058: {"id":"close","duration":1.05,"tag":"B","animal":false},
  B059: {"id":"putaway","duration":1.58,"tag":"B","animal":false},
  A055: {"id":"block","duration":2.1,"tag":"A","animal":false},
  A056: {"id":"hook","duration":2.48,"tag":"A","animal":false},
  B013: {"id":"hover","duration":1.9,"tag":"B","animal":false},
  A094: {"id":"earL","duration":1.38,"tag":"A","animal":true},
  A095: {"id":"earR","duration":1.38,"tag":"A","animal":true},
  B004: {"id":"petlive","duration":3.42,"tag":"B","animal":false},
  A098: {"id":"nuzzle","duration":2.92,"tag":"A","animal":true},
  B012: {"id":"face","duration":2.6,"tag":"B","animal":false},
  A104: {"id":"dragDoor","duration":4.32,"tag":"A","animal":true},
  A100: {"id":"hold","duration":1.74,"tag":"A","animal":true},
  A101: {"id":"dive","duration":1.66,"tag":"A","animal":true},
  A102: {"id":"peek","duration":2.58,"tag":"A","animal":true},
  A103: {"id":"pop","duration":2.04,"tag":"A","animal":true},
  A105: {"id":"warp","duration":2.84,"tag":"A","animal":true},
  B143: {"id":"play-home","duration":3.1,"tag":"B","animal":false},
  B083: {"id":"sliders-off","duration":3.55,"tag":"B","animal":false},
  B085: {"id":"settings-work","duration":5.05,"tag":"B","animal":false},
  B146: {"id":"brush","duration":2.4,"tag":"B","animal":false},
  B145: {"id":"fish","duration":2.36,"tag":"B","animal":false},
  A149: {"id":"selfPat","duration":2.83,"tag":"A","animal":true},
  B144: {"id":"pat","duration":2.36,"tag":"B","animal":false},
  A150: {"id":"tailGate","duration":4.32,"tag":"A","animal":true},
})

for (const clip of Object.values(clips)) Object.freeze(clip)

export function createRig() {
  // B054–56 keep Claude's yaw, pitch and opposing 24 rad/s strokes.
  // Let the lid occlude part of the far paw. Reuse the key plane on exits.
  const deskModel=Object.freeze({headYaw:.82,bodyYaw:.6,depth:60,far:-7,near:30})
  let frameFull=false,frameDark=false,adaptFace
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  // The persona's coat. null is doko's own black, which every drawing path below keeps as is.
  let pelt=null
  // Only the eyes take this colour. Props, paws and screens keep the theme's blue.
  let eyeInk=EYE_INK["01"]
  // The pale-coat keyline belongs to light mode only. In dark mode the
  // exposed fur is lit once, after the head, paws and props are composited.
  let frameCoat
  const rimColour=()=>frameDark?null:pelt?.rim
  const rimWidth=(edge,own)=>frameDark?0:pelt?(pelt.rim?own:0):edge
  function setFrame(full,dark,overlay,coat){
    frameCoat=coat
    pelt=CAT_COATS[coat]||null
    eyeInk=EYE_INK[coat]||EYE_INK["01"]
    frameFull=!!full
    frameDark=!!dark
    adaptFace=overlay
  }
// ─────── rig.js ───────
// 来自《听见你了》①。保留原稿贝塞尔曲线与投影，动作以同一肩、腕、胯和地面为基准。
// Continuity between the independent A, B and studio animation clocks.
// Only one cat is drawn. Interruptions pick up the last projected joints and
// expressions, including a partially completed turn. Scrubbing seeks the source.
const Flow=(()=>{
 const ramp=t=>(t=Math.max(0,Math.min(1,t)),t*t*(3-2*t)), L=(a,b,t)=>a+(b-a)*t
 let prior=null,from=null,frame=null,now=0,age=1,start=0,forced=false,seek=false,serial=0,freeze=0
 let here=null,tag='',mode='',stamp=0,prevMode='',pause=false,depth=0,elapsed=0
 const active=g=>frame&&g===here
 const phase=(ds,delay=0)=>from?ramp((age-delay)/ds):1
 // Looking up from rest to a new job is a whole turn of the head. It takes the
 // time of one, while the takes themselves and every other handoff keep theirs.
 const turnTime=usual=>/^(?:A049|B052|B053)\//.test(frame?.id)?.36:usual
 const lift=(a,b,t)=>typeof b==='number'&&Number.isFinite(a)?L(a,b,t):b
 function values(a,b,t){
   if(!a||t>=1)return {...b}
   const c={...b}
   for(const k in b)c[k]=lift(a[k],b[k],t)
   return c
 }
 const read=M=>({a:M.a,b:M.b,c:M.c,d:M.d,e:M.e,f:M.f})
 function begin(g,time,kind,live){
   now=time*.001;here=g;mode=kind;elapsed=Math.max(0,Math.min(.119,now-stamp));stamp=now
   if(live){prior=from=frame=null;return}
   if(!pause)freeze+=elapsed
   frame={items:{},counts:{},mode,painted:false,initial:read(g.getTransform())}
 }
 // The head on its own faces the page, the seated one is drawn from three quarters
 // in its own units. Express the drawn head the way the other form reads it.
 const headFit=.91, seatedYaw=.90, seatedRoll=8.4, deg=180/Math.PI
 function reform(last){
   const {head,body,rig}=last
   if(mode==='full')return {...last,
     head:head&&{...head,k:head.k/headFit},
     facing:rig&&{yaw:seatedYaw+(Math.PI/2-rig.look)*2.56,pitch:rig.pitch*2.75,
       angle:-seatedRoll-.84*(rig.hl||0)*deg,ears:[rig.earR,rig.earL].map(v=>38*(v||0)+28*(rig.ear||0))}}
   if(!body)return last
   return {...last,
     head:head&&{...head,k:head.k*headFit},
     rig:{look:Math.PI/2-(body.yaw-seatedYaw)/2.56,pitch:body.pitch/2.75,
       hl:-(body.angle+seatedRoll)/.84/deg,earR:body.ears[0]/38,earL:body.ears[1]/38,ear:0}}
 }
 function scene(id,paused=false){
   if(!frame)return
   frame.seeking=seek
   if(seek||reduced?.matches){
     from=null;prior=null
   }else if(prevMode!==mode){
     from=prior&&reform(prior);start=freeze
   }else if((tag!==id||forced)&&prior){
     from=prior;start=freeze
   }
   frame.landing=paused&&(from?.id==='played-return'||from?.id==='play/stand')
   tag=id;prevMode=mode;forced=seek=false;pause=paused&&!frame.landing
   age=from?freeze-start:10
   if(age>.56)from=null
   frame.id=id
 }
 function finish(){
   if(frame&&frame.painted){
     if(from){
       const closing=(!frame.station&&from.station)?outDesk(here,true):null
       closing?.base()
       for(const [n,v] of Object.entries(from.items))if(!frame.items[n]){
         // Retire a carried prop once, even across rapid interruptions.
         // Never carry a receipt or an attachment into another action.
         // B082 already withdraws its own switches, including the paw holding them.
         if(/^(?:sheet|give-|pageOut-|stamp-|slider-)/.test(n))continue
         if(/^(?:leaf|display|beam|tool)/.test(n))continue
         const since=v.leavingAt??freeze
         const k=v.k*(1-phase(v.paw?.16:.275,v.paw?.025:0))
         if(k>.004 && freeze-since<.29)paint(n,{...v,k,leavingAt:since},true)
       }
       closing?.lid()
       // When the paws take the weight the floating shadow loses it.
       if(from.floor&&!frame.floor&&frame.ground?.contact&&age<.26){
         const m=frame.floor={...from.floor,k:from.floor.k*(1-phase(.26))}
         here.save();here.setTransform(frame.initial);paintFloor(here,m);here.restore()
       }
     }
     const dest=frame.opacity??1
     const lastAlpha=prior?.opacity??1
     frame.opacity=frame.seeking||pause?dest:Math.max(lastAlpha-elapsed*7.5,Math.min(lastAlpha+elapsed*6,dest))
     if(frame.opacity<1){
       const g=here
       g.save();g.resetTransform();g.globalCompositeOperation='destination-in'
       g.globalAlpha=frame.opacity;g.fillStyle='#000';g.fillRect(0,0,g.canvas.width,g.canvas.height)
       g.restore()
     }
     prior=frame
   }
   frame=null
 }
 // One contact shadow in rail coordinates. Keep its current centre,
 // footprint and density when the next shot uses a different drawing rig.
 function floorLight(g,work,x=0,rise=0,strength=1){
   const goal={x,y:42.6+work*5,r:31+rise*.72+work*4,k:(.137-rise*.014+work*.018)*strength}
   // Blend the shadow in the rail's coordinates, including the sideways
   // travel between a doorway and the keyboard.
   const atDoor=active(g)&&(frame.id==='play/stand'||frame.id==='played-return')
   if(atDoor){
     const M=g.getTransform(),origin=frame.initial
     goal.x+=(M.e-origin.e)/origin.a;goal.y+=(M.f-origin.f)/origin.d
     g.save();g.setTransform(origin)
   }
   const startShade=from?.floor || (from?.ground?.contact?{...goal,k:0}:null)
   const m=active(g)?(frame.floor=values(startShade,goal,phase(.26))):goal
   paintFloor(g,m)
   if(atDoor)g.restore()
 }
 function paintFloor(g,m){
   if(m.k<=0)return
   g.save()
   g.globalCompositeOperation='destination-over'
   g.translate(m.x,m.y);g.scale(m.r,5)
   const shade=g.createRadialGradient(0,0,0,0,0,1)
   shade.addColorStop(0,'rgba(24,31,45,'+m.k+')')
   shade.addColorStop(1,'rgba(24,31,45,0)')
   g.fillStyle=shade;g.fillRect(-1,-1,2,2)
   g.restore()
 }
 function face(g,p,o,B,sit){
   if(!active(g)||frame.face)return [p,o]
   const a=B?o.face:null
   if(B&&(!a||a.length<2))return [p,o]
   const E=B?{w0:a[0].w,w1:a[1].w,h0:a[0].h,h1:a[1].h,b0:a[0].curve,b1:a[1].curve,
     t0:a[0].tilt*180/Math.PI,t1:a[1].tilt*180/Math.PI,c:a[0].corner||0,sp:(a[0].gap+a[1].gap)/2,
     dx:(a[1].gap-a[0].gap)/2,dy:(a[0].drop+a[1].drop)/2}:Rig.eyeOf(o.eye,p)
   // Adapt the live expression before storing it as the next transition origin.
   let target={...E,px:o.px||0,py:o.py||0,lid:o.lid??1}
   const patch=adaptFace?.({eye:target,pose:p,view:o,full:frameFull,dark:frameDark})
   if(patch){
     if(patch.pose)p={...p,...patch.pose}
     if(patch.view)o={...o,...patch.view}
     if(patch.eye)target={...target,...patch.eye}
     frame.native=patch
   }
   const f=frame.face=values(from?.face,target,phase(.184,.022))
   frame.painted=true
   let pose={...p},view={...o}
   if(patch||from?.face&&age<.207){
     view.px=f.px;view.py=f.py;view.lid=f.lid
     if(B)view.face=a.map((v,i)=>({...v,w:f['w'+i],h:f['h'+i],tilt:f['t'+i]*Math.PI/180,
       curve:f['b'+i],drop:f.dy,gap:f.sp+(i?1:-1)*f.dx,corner:f.c}))
     else view.eye=f
   }
   if(!sit){
     const dest={...p,look:(o.yaw??Math.PI/2)+(o.lookYaw||0)+(p.hy||0),pitch:(p.hp||0)+(o.lookPitch||0)}
     const span=turnTime(.28),r=frame.rig=values(from?.rig,dest,phase(span))
     if(from?.rig&&age<span){
       for(let k of ['earL','earR','ear','hl','hp','hy','sq','roll','ku','kf','hu','hf','cf','cu','arch','flr','frr','flf','frf','flu','fru','blf','brf','blu','bru','lift'])
         if(k in pose)pose[k]=r[k]
       view.lookYaw=r.look-(o.yaw??Math.PI/2)-(pose.hy||0)
       view.lookPitch=r.pitch-(pose.hp||0)
     }
   }
   return [pose,view]
 }
 function head(g,H,seated=false,walking=false){
   if(!active(g)||frame.head)return
   const M=g.getTransform(),pt=M.transformPoint({x:H[0],y:H[1]})
   const m=frame.head=values(from?.head,{x:pt.x,y:pt.y,k:Math.hypot(M.a,M.b)},phase(.291))
   if(!from?.head||age>=.291)return
   if(!seated&&!walking&&from.ground&&mode==='head'){
     const {parts,centre,rim,coat,contact,footing}=from.ground
     const A={...from.ground.A,e:from.ground.A.e+m.x-from.head.x,f:from.ground.A.f+m.y-from.head.y}
     const k=Math.max(.001,(from.ground.span??1)*(1-phase(.226)))
     // Another interruption goes on from the size the body has now.
     if(k>.02)frame.ground={...from.ground,A,span:k}
     if(contact){
       g.save();g.setTransform(footing);g.globalCompositeOperation='destination-over'
       contact(k)
       g.restore()
     }
     g.save()
     g.setTransform(A)
     g.translate(...centre);g.scale(k,k);g.translate(-centre[0],-centre[1])
     g.lineJoin=g.lineCap='round';g.strokeStyle=rimColour();g.fillStyle=pelt?.body.torso||'#14151a'
     if(rim&&!frameDark){g.lineWidth=rim*2;for(const p of parts)g.stroke(p)}
     if(coat)coat()
     else for(const p of parts)g.fill(p)
     g.restore()
   }
   const v=m.k/(Math.hypot(M.a,M.b)||1)
   g.setTransform(M.a*v,M.b*v,M.c*v,M.d*v,m.x-v*(pt.x-M.e),m.y-v*(pt.y-M.f))
 }
 function body(g,d,u,arms,reference){
   if(!active(g)||frame.body)return
   const seated=from?.body,a=seated||from?.facing,b=u.m
   if(!frame.face)[d.p,d.o]=face(g,d.p,d.o,false,true)
   if(reference&&frame.native){
     const p=frame.native.pose||{},v=frame.native.view||{}
     b.ears=b.ears.map((e,i)=>e+38*(p[i?'earL':'earR']||0)+28*(p.ear||0))
     b.angle-=(p.hl||0)*180/Math.PI
     b.pitch+=((p.hp||0)+(v.lookPitch||0))*2.75
     b.yaw-=((p.hy||0)+(v.lookYaw||0))*2.56
     b.press+=(p.sq||0)*3
   }
   const target={sweepFoot:0,stand:0,fold:0,work:0,base:0,tip:0,tx:0,ty:0,soften:0,...b,air:u.air,turn:u.turn||0,cover:d.p.cover||0,tuck:d.o.tuck||0}
   const m=values(a,target,phase(.323,.022))
   if(a){
     for(const k of ['yaw','pitch','turn'])m[k]=lift(a[k],target[k],phase(turnTime(.209)))
     for(const k of ['dx','dy','angle','press','soften'])m[k]=lift(a[k],target[k],phase(.271,.009))
     for(const k of ['base','tip','tx','ty'])m[k]=lift(a[k],target[k],phase(.389,.055))
     m.ears=b.ears.map((v,i)=>lift(a.ears[i],v,phase(.19,.025*i)))
   }
   frame.body=m
   const M=frame.origin=values(from?.origin,read(g.getTransform()),phase(.346))
   g.setTransform(M)
   const seatH=[(148+m.dx-183)*.687,(139+m.dy-318)*.687+m.air]
   if(!seated&&from?.head){
     // The growing torso follows the head. Its contact shadow stays on the
     // floor, rather than being projected below the feet during the turn.
     const floor=g.getTransform()
     head(g,seatH,true)
     frame.toFloor=floor.multiply(g.getTransform().inverse())
     frame.origin=read(g.getTransform())
   }else{
     const p0=g.getTransform().transformPoint({x:seatH[0],y:seatH[1]})
     frame.head={x:p0.x,y:p0.y,k:Math.hypot(M.a,M.b)}
   }
   Object.assign(u,{m,air:m.air,turn:m.turn,work:m.work})
   u.arms=frame.arms=arms.map((v,i)=>{
     const old=from?.arms?.[i]
     const t=phase(.32,.028+i*.034)
     const l=values(old,v,t)
     if(old){
       const dist=Math.hypot(v.x-old.x,v.y-old.y)
       l.y-=Math.min(24,dist*.28)*Math.sin(t*Math.PI)
     }
     return l
   })
   d.p={...d.p,cover:m.cover};d.o={...d.o,tuck:m.tuck}
   if(reference&&(frame.native||a&&age<.349)){
     const c=d.o
     d.face=()=>Rig.drawEyes(g,{p:d.p,o:c,ca:1,sa:0},Rig.THEME,One.clip)
     u.resolve=true
   }
 }
 // A lid on its way lifts the computer a little. The station holds this lift, so that
 // neither the end of a blend nor an interruption halfway drops it.
 const swing=open=>mode==='head'?12.4*Math.sin(Math.PI*ramp((open-.02)/.98)):0
 // Transform the computer about the hinge, independently of the head.
 function table(g,L0,M=g.getTransform()){
   if(!active(g)||frame.station)return null
   const a=from?.station
   let dest={...read(M),open:L0.open,k:L0.k??1,up:(L0.up||0)-swing(L0.open),depth:L0.f??42,yaw:L0.yaw??.841,deck:L0.deck||0}
   const startOn=(!a||a.k<.02)&&from&&dest.open>.12
   const v=values(a,dest,phase(.31))
   // The hinge moves between adjacent takes, but the hardware must not
   // switch from the Claude drawing to the transition proxy on every beat.
   if(a && a.yaw===dest.yaw && a.depth===dest.depth && a.open===1 && dest.open===1 &&
       Math.abs(a.e-dest.e)+Math.abs(a.f-dest.f)<.5 && a.a===dest.a){
     frame.station=dest
     return null
   }
   if(startOn){
     v.open*=phase(.215,.101);v.k*=phase(.235);v.depth+=16*(1-phase(.305))
     v.up-=17*(1-phase(.32))+11*Math.sin(Math.PI*phase(.23,.10))
   }
   frame.station=v
   return (a&&age<.31||startOn&&age<.34)?v:null
 }
 // Reuse the open laptop's paths for both fills and rims. A discarded
 // offscreen canvas could leave the rims behind without the silver panels.
 let openDesk
 function computerPaths(w){
   const steady=w.open===1&&w.k===1&&w.deck===1
   if(steady&&openDesk&&openDesk.yaw===w.yaw&&openDesk.depth===w.depth)return openDesk.paths
   const paths=Rig.plane({o:{yaw:w.yaw},dy:0,pr:a=>[a[0],a[2]*Math.sin(.42)-a[1]*Math.cos(.42)]},Rig.THEME,{...w,f:w.depth})
   if(steady)openDesk={yaw:w.yaw,depth:w.depth,paths}
   return paths
 }
 function leaves(g,w){
   const p=computerPaths(w)
   function part(lid){
     if(w.k<.004)return
     g.save();g.setTransform(w);g.translate(0,-w.up*Math.cos(.42))
     // Both rims lie under the whole computer, as they do while the lid rests.
     if(!lid&&frameDark&&mode==='head'){
       g.lineJoin='round';g.lineWidth=4.55*w.k;g.strokeStyle='#f8faff';g.stroke(p.base);g.stroke(p.lid)
     }
     if(lid){g.fillStyle=Rig.THEME.lap;g.fill(p.lid);g.fillStyle=Rig.THEME.tint;g.fill(p.dot)}
     else{if(p.foot){g.fillStyle='#8E98AA';g.fill(p.foot)}
       g.fillStyle=Rig.THEME.lapD;g.fill(p.base);g.fillStyle='#8E98AA';p.keys.forEach(z=>g.fill(z))}
     g.restore()
   }
   return {base:()=>part(false),lid:()=>part(true)}
 }
 function foldStation(a,time){
   const h=ramp((time-.037)/.208),r=ramp((time-.228)/.216)
   return {...a,open:a.open*(1-h),k:a.k*(1-r),depth:a.depth+13*r,up:a.up-14*Math.sin(h*Math.PI)-18*r}
 }
 function outDesk(g,split=false){
   const a=from?.station
   if(!active(g)||!a||frame.station)return
   if(frame.id==='play/stand'){
     const v=frame.station={...a,open:1,k:1}
     const q=leaves(g,v)
     if(split)return q
     q.base();q.lid()
     return
   }
   if(age>.451||a.up< -44&&a.open<.08||frame.id?.startsWith('B059/'))return
   const v=frame.station=foldStation(a,age)
   const q=leaves(g,v)
   if(split)return q
   q.base();q.lid()
 }
 function desk(g,d){
   if(!active(g))return
   const L=d.o.lap||d.o.laptop
   let q
   if(d.base&&L){
     const v=table(g,{yaw:d.o.yaw,...L})
     if(v)q=leaves(g,v)
   }else if(from?.station&&!d.o.external)q=outDesk(g,true)
   if(q)Object.assign(d,q)
 }
 function plane(g,L,M,mid){
   const v=table(g,L,M)
   const rot=L.open??0, h=swing(rot)
   const openDeck=L.deck===1&&rot===1
   if(!v&&h<=.0124&&!openDeck)return false
   const layout=v||{...read(M),depth:L.f??42,open:rot,yaw:L.yaw,k:L.k??1,up:(L.up||0)-h,deck:L.deck||0}
   const q=leaves(g,layout);q.base();mid?.();q.lid()
   return true
 }
 // A prop keeps its own drawing function and world-space attachment. It can
 // finish folding away after a cut even when the next clip has no such prop.
 let rearLayer
 function backPaint(g,v){
   // One reusable temporary backing layer for vector details in a rear prop.
   if(!rearLayer)rearLayer=document.createElement('canvas')
   if(rearLayer.width!==g.canvas.width||rearLayer.height!==g.canvas.height){
     rearLayer.width=g.canvas.width;rearLayer.height=g.canvas.height
   }
   const b=rearLayer.getContext('2d')
   b.clearRect(0,0,rearLayer.width,rearLayer.height);b.drawImage(g.canvas,0,0)
   g.save();g.resetTransform();g.clearRect(0,0,rearLayer.width,rearLayer.height);g.restore()
   g.translate(v.x,v.y+5*(1-v.k));g.scale(v.k,v.k);g.translate(-v.x,-v.y);v.draw()
   g.resetTransform();g.drawImage(rearLayer,0,0)
 }
 function paint(n,v,leaving){
   frame.items[n]=v
   if(v.k<.002)return
   const g=here
   depth++;g.save()
   try{
     g.setTransform(v.M)
     if(leaving&&v.rear){backPaint(g,v);return}
     if(n.startsWith('phone-')||n.startsWith('callBand-')){
       const y=1-v.k
       g.translate(0,-(n.startsWith('callBand-')?53:19)*y);g.globalAlpha*=ramp(v.k*1.22);v.draw();return
     }
     g.translate(v.x,v.y+(1-v.k)*(v.paw?12:5));g.scale(v.k,v.k);g.translate(-v.x,-v.y)
     v.draw()
   }finally{g.restore();depth--}
 }
 function item(g,name,x,y,draw,rear=false,paw=false){
   if(/^(?:leaf|display|beam|tool)/.test(name))return
   if(!active(g)||depth)return draw()
   const id=name+'-'+(frame.counts[name]=(frame.counts[name]||0)+1),M=read(g.getTransform())
   const delayed=/^object/.test(name)&&!from?.station
   const old=from?.items[id],t=phase(paw?.222:.243,paw?.043:delayed?.175:0)
   if(old&&t<1){
     const sx=old.M.a*old.x+old.M.c*old.y+old.M.e,sy=old.M.b*old.x+old.M.d*old.y+old.M.f
     M.e=L(sx-M.a*x-M.c*y,M.e,t);M.f=L(sy-M.b*x-M.d*y,M.f,t)
   }
   paint(id,{k:L(old?.k||0,1,t),M,x,y,draw,rear,paw},false)
 }
 function veil(g,v){if(active(g))frame.opacity=v}
 function stride(g,body,centre,rim,fur){
   if(!active(g)||mode!=='head')return false
   const enter=from?.head&&!from.body&&!from.ground
   const span=enter?phase(.266):1
   frame.ground={parts:[body],centre,rim,A:read(g.getTransform()),span}
   if(span>=1)return false
   if(span>.1){
     g.save()
     g.translate(...centre);g.scale(span,span);g.translate(-centre[0],-centre[1])
     if(rim){g.lineWidth=2*rim;g.strokeStyle=rimColour();g.stroke(body)}
     g.fillStyle=fur;g.fill(body)
     g.restore()
   }
   return true
 }
 // How much of a seated body has grown out from behind the head, 1 once it is all there.
 function grown(){
   if(!frame||!from?.head||from.body||age>=.26)return 1
   return L(from.ground?from.ground.span??1:.075,1,phase(.26))
 }
 function ground(g,parts,centre,rim,coat,contact){
   if(!active(g)){contact(1);return}
   const k=grown()
   const current=g.getTransform(),A=read(current)
   const footing=frame.toFloor?read(frame.toFloor.multiply(current)):A
   g.save();g.setTransform(footing);contact(k);g.restore()
   frame.ground={parts,centre,rim,A,span:k,coat,contact,footing}
   if(k<1){
     g.translate(...centre);g.scale(k,k);g.translate(-centre[0],-centre[1])
     return k
   }
 }
 // Keep the outline used to paint this frame. The two drawing rigs have different
 // head projections, and a tilted ear can be outside the avatar button.
 function outline(g,path){
   if(active(g)&&mode==="head")frame.outline={path,transform:g.getTransform()}
 }
 function overHead(x,y){
   if(!prior?.outline||!here)return false
   const {outline,station}=prior
   here.save()
   try{
     here.setTransform(outline.transform)
     if(!here.isPointInPath(outline.path,x,y))return false
     if(!station||station.open<=.2||station.k<.004)return true
     // The lid is in front of the chin. Project it only when the pointer is on the head.
     here.setTransform(station)
     here.translate(0,-station.up*Math.cos(.42))
     return !here.isPointInPath(computerPaths(station).lid,x,y)
   }finally{here.restore()}
 }
 // Reuse the projected joints, hit outline and open lid for the next
 // handoff, but keep the current expression as its starting point.
 function typingPose(){
   const pose=frame
   return (g,eyes,x,y)=>{
     const [,view]=face(g,{},{face:eyes,lid:1,px:-.54*x,py:-.8*y},true,false)
     frame={...pose,face:frame.face,native:frame.native}
     return view.face
   }
 }
 return {begin,finish,veil,scene,stride,ground,floorLight,outline,overHead,typingPose,deskSpace(g,v){
     if(!active(g))return v
     return frame.web=from?L(from.web||0,v,phase(.325)):v
   },hiddenDesk:table,face,head,body,desk,plane,item,
   // The head as it is drawn in this frame, in canvas pixels, also halfway between two takes.
   get skull(){return frame?.head},
   get depart(){
     if(!prior)return 0
     if(prior.station?.k>.02)return .431
     if(prior.id!=='idle')return prior.body?.work>.2 ? .375 : .292
     return prior.body?.soften>.08 ? .243 : prior.head?.k ? .113 : .048
   },
   get transferAge(){return age},get landing(){return !!frame?.landing},
   get moving(){return !!from&&age<.56},get working(){return !!prior?.station&&prior.station.k>.5},
   get station(){return prior?.station&&prior.station.k>.5?{...prior.station,open:1,k:1}:null},
   foldStation,drawStation(g,v){if(!v)return;const q=leaves(g,v);q.base();q.lid()},
   keepStation(v){if(frame&&v)frame.station={...v}},
   reset(){seek=true},cut(){forced=true},get live(){return !!frame}}
})()

const One=(()=>{
const poses = [
  {skull:[148,139,8.4,-.90,-.06,.985,1,-4,3],
   chest:[84,221, 109,151,196,5, -5, 24], back:[239,210,269,267,216,321], tail:[236,265,262,272,282,261,300,256,15,19]}
];
const RAD=Math.PI/180;
const clamp=(a,lo,hi)=>Math.max(lo,Math.min(hi,a));
const mix=(a,b,t)=>a+(b-a)*t;
const pt=(x,y)=>[x,y];
const fmt=n=>Math.round(n*100)/100;
const xy=p=>fmt(p[0])+','+fmt(p[1]);
const contour=pts=>'M'+xy(pts[0])+'C'+pts.slice(1).map(xy).join(' ')+'Z';

// Anticipation, response, follow-through and recovery for each seat.
// dx,dy,roll,yaw,pitch, shoulder dx, shoulder dy, compression.
const gestures=[
 [[3,5,1.7,.10,-.14,2,4,.72],[-17,-9,-6,-.31,.43,-10,-5,-.18],[-14,-7,-3,.1,.27,-9,-4,0],[-1,1,1,.08,-.05,-1,1,.09]]
];
// secondary motion at the ears and the tip of the tail
const accents=[
 [-15,5, 4,-12]
];
// Cubic interpolation with zero velocity at extrema, continuous through monotone runs.
function spline(t,times,v){
 let n=times.length-1,j=0;
 if(t<=times[0])return v[0];
 if(t>=times[n])return v[n];
 while(t>times[j+1])j++;
 function slope(k){
   if(!k||k===n)return 0;
   const a=(v[k]-v[k-1])/(times[k]-times[k-1]), b=(v[k+1]-v[k])/(times[k+1]-times[k]);
   return a*b>0?2*a*b/(a+b):0;
 }
 const h=times[j+1]-times[j],u=(t-times[j])/h;
 return mix(v[j],v[j+1],u*u*(3-2*u))+h*u*(1-u)*((1-u)*slope(j)-u*slope(j+1));
}
function move(i,t){
 const a=gestures[i], b=accents[i], track=(times,values)=>spline(t,times,values);
 const [dx,dy,angle,yaw,pitch,sx,sy,press]=a[0].map((_,k)=>{
   // Sequence each gesture from its leading joint.
   const lag=[
    [4,30,20,-22,44,-28,10,0],
   ][i][k];
   return track([94+lag,392+lag,751+lag,1260+lag,1910+lag,2240+lag],[0,...a.map(r=>r[k]),0]);
 });
 const ear=(side)=>{
   const lag=side===[0,1,1,1,0,0][i]?0:86;
   return spline(t-lag,[0,151,340,580,815,1260,1790,2000,2250],[0,b[side],-b[side]*.22,5+press*3,-4,b[side]*.27,-2,1.5,0]);
 };
 const base=track([140,506,847,1212,1850,2160,2420],[0,-.22,.88,.69,.17,-.08,0]);
 const tip=track([233,599,1005,1341,1760,2083,2330,2560],[0,-.23,1,.8,.47,-.14,.025,0]);
 const soften=spline(t-[8,23,-15,36,69,-35][i],[220,387,464,694,1125,1459,1970,2240],[0,[.86,.8,.95,.72,1,.84][i],.70,-.08,.03,.16,.04,0]);
 return {dx,dy,angle,yaw,pitch,sx,sy,press,soften,ears:[ear(0),ear(1)],base,tip,tx:tip*b[2],ty:tip*b[3]};
}

function anatomy(m){
 const i=0,s=poses[0];
 const [cx,cy,roll,look,elevation,wide,tall,lTilt,rTilt]=s.skull;
 const ang=roll+m.angle,cs=Math.cos(ang*RAD),sn=Math.sin(ang*RAD);
 const X=cx+m.dx,Y=cy+m.dy;
 const yaw=look+m.yaw, up=elevation+m.pitch;
 const w=1.019*wide*(1+.021*m.press-.02*yaw*yaw),h=tall*(1-.032*m.press);
 function head(u,v){return pt(X+cs*u*w-sn*v*h,Y+sn*u*w+cs*v*h)}
 function ear(side,x,y,k){
   let a=(m.ears[side<0?0:1]+(side<0?lTilt:rTilt))*RAD*side;
   let c=Math.cos(a),z=Math.sin(a),dp=side*59,dx=side*x-dp,dy=y+48;
   return head(side*x+k*(dx*(c-1)-dy*z-6*yaw+side*yaw*2),
               y+k*(dy*(c-1)+dx*z-up*4+side*yaw*4));
 }
 const left=(...a)=>ear(-1,...a),right=(...a)=>ear(1,...a);
 // Ear roots, brow and near/far cheeks respond to pitch and yaw separately.
 const cheek=6*up, chin=78-1.9*up;
 const L=head(-76+2*yaw,46-1.7*yaw-2*up),R=head(76+2*yaw,46+1.7*yaw-2*up);
 const outline=[
   head(-94,3-cheek*.23),
   head(-94,-16),left(87,-26,.05),left(84,-41,.21),
   left(80,-63,.62),left(82,-78,.94),left(75,-89,1),
   left(71,-99.4,1),left(66,-101,1),left(56,-95,1),
   left(44,-87.8,.86),left(37,-78,.67),left(28,-70,.35),
   left(22,-64.67,.15),head(-17-4*yaw,-63-up*3),head(-10-4*yaw,-63.5-up*3),
   head(-3-4*yaw,-64-up*3),head(4-4*yaw,-64-up*3),head(11-4*yaw,-63.5-up*3),
   head(18-4*yaw,-63-up*3),right(22,-65,.15),right(28,-70,.35),
   right(37,-77.5,.67),right(46,-88.5,.86),right(57,-95,1),
   right(67,-100.91,1),right(72,-98.5,1),right(75,-88,1),
   right(82,-76.5,.94),right(80,-62,.62),right(84,-41,.21),
   right(87,-27,.05),head(94,-15),head(94,3-cheek*.23),
   head(94,20),head(88+2*yaw,33+yaw),R,
   head(59+2*yaw,65+yaw-2*up),head(32+4*yaw,chin),head(5*yaw,chin),
   head(-32+4*yaw,chin),head(-59+2*yaw,65-yaw-2*up),L,
   head(-88+2*yaw,33-yaw),head(-94,20),head(-94,3-cheek*.23)
 ];
 for(let k=3;k<outline.length-1;k+=3){
   const [a,b,c]=outline.slice(k-1,k+2);
   const u=c[0]-a[0],v=c[1]-a[1],l=Math.hypot(u,v);
   const r=Math.hypot(b[0]-a[0],b[1]-a[1])/l;
   const f=Math.hypot(b[0]-c[0],b[1]-c[1])/l;
   outline[k-1]=pt(b[0]-u*r,b[1]-v*r);
   outline[k+1]=pt(b[0]+u*f,b[1]+v*f);
 }
 const eyes=[-1,1].map(d=>{
   const x=17.8*yaw+d*35.9*(1-.044*yaw*yaw),
     y=11-12.7*up+d*.9*yaw-.85*m.soften;
   const rx=15.3*(1-.092*d*yaw-.019*yaw*yaw),
     ry=15.4*(1-.61*m.soften-.035*d*yaw);
   const p=(a,b)=>head(x+rx*a,y+ry*b-.68*d*up*a+.31*yaw*a);
   const points=[p(-1,.46),p(-.83,-.195),p(-.45,-.57),p(0,-.57),p(.45,-.57),p(.83,-.195),p(1,.46)];
   return ['M'+xy(points[0])+'C'+points.slice(1).map(xy).join(' '),fmt(13.55*(1-.05*d*yaw-.094*m.soften))];
 });
 // Shoulders meet the same moving cheek tangents. Wrists shift under load, toes stay put.
 const [chx,chy,F,S,N,D,slant,bow]=s.chest;
 const [bx,by,hx,hy,rx,ry]=s.back;
 const C=pt(chx+m.sx,chy+m.sy),H=pt(hx+1.6*m.press,hy+.34*m.sy),B=pt(rx,ry);
 const rt=pt(bx+m.sx*.64,by+m.sy*.83);
 const wrist=m.sx*.24-1.5*m.press, l=F+wrist,r=N+wrist;
 const wristY=305+m.sy*.14-D;
 const outer=[C, pt(C[0],C[1]+(wristY-C[1])*.48),pt(l+3,wristY-(wristY-C[1])*.28),pt(l,wristY)];
 const fore=[pt(l,wristY),pt(l-3,wristY+18),pt(F+2,335-D),pt((F+S)/2,335-D),
        pt(S-7,335-D),pt(S-1,329-D),pt(S,318-D*.4)];
 const near=[pt(S,318-D*.4),pt(S+1,329),pt(S+7,335),pt((S+N)/2,335),
        pt(N-5,335),pt(r+2,326),pt(r,312)];
 const join=pt(S+slant+m.sx*.82,248+m.sy*.87);
 const farPoints=([...outer,...fore.slice(1),pt(S+1,304),pt(join[0]+5,279),join,
        pt(join[0]-3,join[1]-31),pt(C[0],C[1]-36),C]);
 const nearPoints=([join,pt(join[0],274+m.sy*.68),pt(S+wrist+4,286),pt(S+1+wrist,301),
        pt(S-2+wrist,316),pt(S-3,335),near[3],...near.slice(4),
        pt(r-4,284),pt(r+bow+m.sx*.5,263+m.sy*.62),pt(r+bow+m.sx,221+m.sy),
        pt(r+bow+m.sx,178+m.sy),pt(join[0],join[1]-46),join]);
 const base=[H,pt(H[0],hy+(ry-hy)*.67),pt(rx+(hx-rx)*.64,ry),B];
 function along(offset,u,k){
   const [a,b,c,d]=outline.slice(offset,offset+4),v=1-u;
   const point=[0,1].map(j=>a[j]*v*v*v+3*b[j]*u*v*v+3*c[j]*u*u*v+d[j]*u*u*u);
   const tangent=[0,1].map(j=>(b[j]-a[j])*v*v+2*(c[j]-b[j])*u*v+(d[j]-c[j])*u*u);
   const len=Math.hypot(...tangent);
   return [point,point.map((x,j)=>x+ k*tangent[j]/len)];
 }
 const [neck,chestIn]=along(39,[.90,.90,.80,.70,.75,.88][i]+(i===1?Math.max(0,-m.angle)*.007:0),-13.5);
 const [shoulder,spineIn]=along(33,[.66,.72,.54,.53,.69,.79][i],Math.max(12,(rt[1]-R[1])*.34));
 const cx2=pt(C[0],C[1]-Math.max(10,(C[1]-neck[1])*.52));
 const backBend=clamp((rt[0]-shoulder[0])*.61+5,11,23);
 const torso=([neck,chestIn,cx2,C,...outer.slice(1),...fore.slice(1),...near.slice(1),
   pt(r+1.1,320),pt(mix(r,rx,.45),ry),B,...base.slice(0,3).reverse(),
   pt(H[0],H[1]-(H[1]-rt[1])*.52),pt(rt[0]+(hx-bx)*.57,rt[1]+(hx-bx)*.29),rt,
   pt(rt[0]-backBend,rt[1]-backBend*.51),spineIn,shoulder,head(60,-4),head(-59,-4),L]);
 const [px,py,ax,ay,bX,bY,tipX,tipY,r0,r1]=s.tail;
 const root=pt(px,py+m.sy*.23),a=pt(ax,ay+accents[i][3]*m.base*.25),
  b=pt(bX+accents[i][2]*m.base*.65,bY+accents[i][3]*m.base*.63),
  end=pt(tipX+m.tx,tipY+m.ty);
 let top=[],bottom=[];
 for(let j=0;j<=34;j++){
    const u=j/34,v=1-u;
    const pos=k=>v*v*v*root[k]+3*v*v*u*a[k]+3*v*u*u*b[k]+u*u*u*end[k];
    const rate=k=>v*v*(a[k]-root[k])+2*v*u*(b[k]-a[k])+u*u*(end[k]-b[k]);
    const vx=rate(0),vy=rate(1),r=mix(r0,r1,u*u*(3-2*u))/Math.hypot(vx,vy);
    top.push(xy(pt(pos(0)+vy*r,pos(1)-vx*r)));
    bottom.unshift(xy(pt(pos(0)-vy*r,pos(1)+vx*r)));
 }
 const tail='M'+top.join('L')+'A'+r1+' '+r1+' 0 0 1 '+bottom.join('L')+'Z';
 // Render the occlusion falloff in chest space. The tight shadow is darkest
 // where the jaw is closest to the shoulder, the soft one diffuses outwards.
 const lift=clamp((-m.dy+.63*m.sy+9*m.pitch+3*elevation)/16,-1,1);
 const axis=head(5*yaw,chin);
 function penumbra(depth,spread,track){
    const angle=ang*track;
    const sx=mix(C[0]+76,axis[0],track)+5+sn*depth;
    const sy=axis[1]-depth*cs+1.5+lift*1.42;
    return [fmt(sx),fmt(sy),fmt(angle)*RAD,fmt(spread),fmt(depth)];
 }
 const cast=penumbra(57,79+lift*8,.83);
 const ambient=penumbra(40,79+lift*9,.54);
 return {torso,farPoints,nearPoints,head,axis,C,H,B,join,tail,outline:contour(outline),ears:[outline[9],outline[24]],eyes,knots:outline,
         cast,ambient,contact:fmt(.765-lift*.29),soft:fmt(.52-lift*.14),tailX:fmt(end[0]*.8+px*.2),tailShade:fmt(.45-(325-end[1])*.0027)};
}


 const K=.687, O=183, G=318, pi=Math.PI
 const lim=(n)=>clamp(n,0,1), smooth=n=>(n=lim(n),n*n*(3-2*n))
 const tween=(a,b,v)=>a.map((x,i)=>mix(x,b[i],v))
 const add=(p,x,y)=>[p[0]+x,p[1]+y]
 const rgb=(c,a=1)=>'#'+c+Math.round(lim(a)*255).toString(16).padStart(2,'0')
 const gradient=(grad,stops)=>{
   for(const [t,c,a] of stops)grad.addColorStop(t,rgb(c,a))
   return grad
 }
 const dark=[[0,'22263b',.12],[.63,'303549',.04],[1,'333747',0]]
 const ground=[[0,'141426',.23],[.54,'202439',.1],[1,'292f46',0]]
 const paintBase=[[0,'131418'],[.46,'17181c'],[.82,'0f1014'],[1,'08090c']]
 const paintThigh=[[0,'191a1f'],[.64,'17181c'],[1,'111216',0]]
 const paintTail=[[0,'08090b'],[.74,'121317'],[1,'14151a']]
 // The part of a tail curve after its lower right bend, where it comes back in front of the cat.
 // Nothing until the tip has turned back.
 function fromBend(a,b,c,d){
   const along=(p,q)=>q[0]-p[0]+q[1]-p[1],A=along(a,b),B=along(b,c),C=along(c,d)
   if(C>=0)return null
   const s=(B+Math.sqrt(B*B-A*C))/-C,t=s/(1+s)
   const ab=tween(a,b,t),bc=tween(b,c,t),cd=tween(c,d,t),abc=tween(ab,bc,t),bcd=tween(bc,cd,t)
   const z=new Path2D()
   z.moveTo(...tween(abc,bcd,t));z.bezierCurveTo(...bcd,...cd,...d)
   return z
 }
 const paintFar=[[0,'08090c',0],[.6,'0f1014'],[.84,'111216'],[1,'0c0d10']]
 const paintNear=[[0,'16171c',0],[.62,'141519'],[.85,'16171b'],[1,'101115']]
 const jaw=[[0,'000105',.95],[.694,'000105',.94],[.73,'000105',.79],[.775,'000105',.44],[.84,'000105',.16],[.913,'000105',.034],[1,'000105',0]]
 const shadow=[[0,'010207',.86],[.45,'010207',.79],[.6,'010207',.53],[.78,'010207',.18],[.91,'010207',.037],[1,'010207',0]]
 // 以骨架中的着地点对齐原稿，插值仅改变肩胛和支点，脚底不随头部浮动。
 function perform(d){
   const {p,o,pr,center,chest,bmode,lift}=d
   const [x,y]=pr(center),[sx,sy]=pr(chest),air=-lift*.91
   const sink=lim(p.sink||0)
   const work=o.load??smooth((pi/2-o.yaw-.06)/.61)
   const front=(o.yaw??pi/2)+(o.lookYaw||0)+(p.hy||0)+(o.paired?.12:0)
   const turn=clamp(Math.atan2(Math.sin(pi/2-front),Math.cos(pi/2-front)),-1.18,1.18)
   const nod=clamp((p.hp||0)+(o.lookPitch||0),-.65,.6)
   const dx=clamp((x*.94+work*14+(p.signature?8*p.swing:0))/K,-49,62)
   const dy=clamp((y-air+(o.paired?109.83:110.74))*.99/K,-32,68)
   const sx1=clamp((sx+.66*(p.support||0)+work*12)/K,-27,44)
   const sy1=clamp((sy-air+59.02+sink*4.2)/K,-17,52)
   const lean=clamp(-.84*(p.hl||0)/RAD-8.4*work-4*turn,-27,24)
   const spin=(p.ear||0)*28
   const flick=clamp((p.curl||0)+(3.054-(o.tail?.[17]?.[0]??3.054))*.6,-1.16,1.22)
   const ears=[p.earR,p.earL].map(v=>clamp(38*(v||0)+spin,-30,37))
   const m={sweepFoot:o.sweepFoot||0,work,dx,dy:dy+work*7,sx:sx1,sy:sy1,angle:lean,yaw:clamp(turn*2.56+work*.73,-.78,2.56),
      pitch:nod*2.75,press:clamp(sink+dy/52+(p.sq||0)*3,-.68,1.5),
      soften:0,ears,base:flick,tip:flick,tx:5*flick,ty:-34*flick}
   // The eye line leads, the sternum follows. The pelvis is the pivot.
   const watch=smooth((.28-turn)/.66), raised=smooth((nod+.087)/.26)
   const rock=smooth((p.ku-127)/16)
   const reach=clamp((p.cf-18)/16,-.6,1)
   const look=lim(.53*watch+.44*raised+.31*rock)
   const bow=clamp(((o.lap||o.laptop)?.open??1),0,1)
   const extend=clamp(1-.86*look+.27*reach-.25*(1-bow),.06,1.14)
   const cushion=clamp((p.cu-67)*.38,-5,4)
   m.dx=mix(dx,clamp(58+20*extend+(p.kf-26)*.71+3*turn+(o.offerX||0)*.68,37,91),work)
   m.dy=mix(dy,clamp(16+16*extend+dy*.61-8*look-cushion-(o.offerY||0)*.85,-14,61),work)
   m.angle=mix(lean,clamp(-.9*(p.hl||0)/RAD-4+4.7*extend-5*look-1.33*turn,-27,18),work)
   m.sx=mix(sx1,clamp(33+10*extend+8*reach+(p.support||0)*.62,15,54),work)
   m.sy=mix(sy1,clamp(6+9*extend-cushion+sy1*.48-7*look,-12,36),work)
   m.yaw+=.28*work*extend
   m.dy-=18*work; m.sy-=8.64*work; m.dx-=4*work
   m.pitch-=.16*work*extend
   m.press+=.24*work*extend
   if(o.stance){
     const standing=m.stand=smooth((p.hu-36)/26)*(1-work)
     const fold=m.fold=smooth((62-p.cu)/30)*(1-work)
     const rest=smooth((89-p.ku)/30), bow=fold*standing
     const low=lim(fold+.12*rest)
     m.dx=mix(m.dx,-16-20*standing-8*bow+18*rest,lim(low+standing))
     m.dy=mix(m.dy,60+29*rest+11*bow,low)-8*standing
     m.sx=mix(m.sx,-11-14*standing,lim(low+standing))
     m.sy=mix(m.sy,42+7*rest+8*bow,low)-6*standing
     m.yaw=mix(m.yaw,clamp(.72*turn,-.56,1.16),1-work)
     m.angle=mix(m.angle,clamp(-.89*(p.hl||0)/RAD-5*bow,-26,22),1-work)
     m.ty+=42*low-96*standing
     m.tx+=13*standing-5*low
     m.press*=1-.56*low
   }
   return {m,air,work,sink,turn}
 }
 // 支撑掌顺着原来的腕线。移动的前掌从脚底翻起，腕部先折，再落到道具上。
 function paw(d,u,key){
    const {p,o,pr,legs,bmode}=d,{air,work,m}=u
    const near=key==='fl',dir=near?1:-1,P=pr(bmode?legs[key].paw:legs[key].toe)
    const groundX=near?173.5:130, groundY=near?314:309
    let [x,y]=[O+P[0]/K,G+(P[1]-air)/K]
    const h=p[key+'u']-12,side=Math.abs(p[key+'r']-dir*-13),dist=p[key+'f']-26
    const up=smooth(Math.max(h/16,(side-2)/27,(dist-5)/26,work*.94))
    const reach=smooth(Math.max(h/7,(side-4)/13,(dist-4)/16,work))
    let k=reach
    let load=smooth((h+1)/11)
    if(near&&p.signature){
      k=p.swing
      x=O+(p.wristX-24-6*p.swing)/K
      y=G+(p.wristY-33*p.swing)/K
    }else if(!work&&p.cover>.01&&p[key+'u']>49){
      x=mix(x,(near?202:95)+m.dx,mix(.18,.79,+!!bmode)*p.cover);y-=16*p.cover
    }
    const free=lim(Math.max(work,up))
    const restX=groundX+clamp((P[0]-dir*13)*1.1,-28,23)
    const restY=groundY-clamp(h*1.4,-2,22)
    if(!p.signature){
      x=mix(restX,x,free)
      y=mix(restY,y,free)
    }
    x=mix(groundX,x,k);y=mix(groundY,y,k)
    // Project the actual key plane; the underside of each paw meets it, not its centre.
    const lap=o.lap||o.laptop, ww=m.work||0
    let keyY=0,keyWeight=0
    if(ww>0){
      const theta=lap?.yaw??o.yaw
      const st=Math.sin(theta),ct=Math.cos(theta),left=key==='fr'
      const edge=left?32:-13,F=(lap?.f??40)+(left?13:19)
      const height=(lap?.up||0)+3.2
      const depth=F*st+edge*ct
      keyY=G+(depth*Math.sin(.42)-height*Math.cos(.42))/K-19
      const travel=lim((p[key+'u']-17.8)/17)
      const keyX=O+(F*ct-edge*st)/K
      let weight=ww*smooth(((lap?.open??0)-.36)/.48)
      const offset=smooth((Math.abs(p[key+'r']-edge)-11)/25)
      const away=Math.max(offset,smooth((p[key+'u']-37)/20),smooth((49-p[key+'f'])/20))
      keyWeight=weight*(1-away)*(1-(o.gripping||0))
      x=mix(x,keyX+clamp(p[key+'f']-57,-5,7)*.61-2.6*travel,keyWeight)
      y=mix(y,keyY-19*travel+lim((18-p[key+'u'])/5)*1.4,keyWeight)
      if(o.pulling&&left&&p.fru<18){
        const anchor=ww*o.pulling
        x=mix(x,163,anchor);y=mix(y,312,anchor)
      }
      if(lap&&o.gripping&&p[key+'u']<39&&y>326)y=326+5*Math.tanh((y-326)*.2)
      k=Math.max(k,keyWeight)
    }

    if(o.stance){
      const w=lim(m.stand+m.fold),bend=m.stand*m.fold
      const foot=smooth((25-p[key+'u'])/12)*w
      x=mix(x,groundX-22*m.stand-45*bend+12*m.fold*(1-m.stand),foot)
      y=mix(y,groundY-10*m.fold,foot)
      k=Math.max(k,w)
    }
    if(o.targetFeet?.[key]){
      const {X,Y,t}=o.targetFeet[key]
      x=mix(groundX,X,t);y=mix(groundY,Y,t)
      k=t
    }
    const high=lim((278-y)/38)*k
    return {near,dir,k,x,y,groundX,groundY,high,free,key:keyWeight,keyY,raised:lim(Math.max((groundY-y)/47,free*.96)),load}
 }
 function shapeLeg(z,m,l){
   const {near,dir,k,x,y,high,groundX,groundY}=l
   const pts=near?z.nearPoints:z.farPoints
   if(!k)return new Path2D(contour(pts))
   // A single silhouette follows shoulder → elbow → wrist. The toe rolls
   // underneath on the way up, keeping a round end even at full flexion.
   const w=m.work||0
   const ax=mix((near?178:123)+m.sx,(near?235:186)+.54*(m.sx-38),w)
   const ay=mix((near?225:220)+m.sy,220+.66*m.sy,w)
   const ordinary=pts.map(v=>{
     const c=smooth((v[1]-ay+8)/Math.max(38,groundY-ay))
     return add(v,(x-groundX)*c,(y-groundY)*c)
   })
   const weight=smooth((Math.hypot(x-groundX,y-groundY)-1)/43+w*.64)
   if(weight<.002)return new Path2D(contour(ordinary))
   const bend=smooth((ay+65-y)/84), wide=clamp((x-ax)/75,-1,1)
   const load=smooth((y-ay)/85),rise=smooth((ay+19-y)/55)
   const ex=mix(ax,x,.23)+dir*bend*(11-6*Math.abs(wide))-w*(near?8:18)
   const ey=ay+34-9*rise+7*load+6*w
   const rx=21.8-.7*w+high*1.4, ry=20.6-2*w
   // A continuous cubic at the wrist. Rotate the toe from vertical to horizontal as the arm folds.
   const tilt=clamp((x-ex)/66,-1,1)*(.6+.93*bend)
   const angle=-tilt
   const px=(x,y)=>[Math.cos(angle)*x-Math.sin(angle)*y,Math.sin(angle)*x+Math.cos(angle)*y]
   const pp=(a,b)=>add([x,y],...px(a,b))
   const F=[ax-23,ay-12],B=[ax+25,ay-12]
   const target=[F,[ax-26,ay+9],[ex-23,ey+7*bend],pp(-rx,0),
     pp(-rx,12),pp(-13,ry),pp(0,ry),pp(13,ry),pp(rx+1,12),pp(rx,0),
     [ex+20,ey-3],[ax+29,ay+13],B,[ax+21,ay-32],[ax-19,ay-32],F]
   const path=new Path2D(contour(ordinary.map((a,i)=>tween(a,target[i],weight))))
   // As the wrist passes the elbow, the forearm turns over the upper arm.
   const fold=weight*smooth((ay+62-y)/56+Math.abs(wide)*.52)
   if(fold>0){
     const q=tween([ax,ay],[ex,ey-17*rise],fold)
     const joint=(a,b,r,R)=>{
       const theta=Math.atan2(b[1]-a[1],b[0]-a[0])
       path.moveTo(a[0]+r*Math.sin(theta),a[1]-r*Math.cos(theta))
       path.arc(a[0],a[1],r,theta-pi/2,theta+pi/2,true)
       path.arc(b[0],b[1],R,theta+pi/2,theta-pi/2,true)
       path.closePath()
     }
     joint([ax,ay],q,23*fold,19.5*fold)
     joint(q,[x,y],19.5*fold,rx*fold)
   }
   return path
 }
 function core(z,m,arms){
   const t=z.torso.map(p=>p.slice()),[far,near]=arms
   const [cx,cy]=z.C,s=m.sx*.53
   const belly=[[cx,cy+28],[cx+4,275+m.sy*.37],[101+s,293],
     [108+s,306],[122+s,316],[141+s*.8,317],
     [146+s*.7,317.4],[151+s*.6,317.5],[160+s*.5,318],
     [167+s*.4,318.4],[173+s*.4,319],[178+s*.3,319.3],
     [185+s*.2,319.7],[191+s*.1,320],[196,320],[204,320.2],[211,321]]
   for(let j=0;j<17;j++)t[j+4]=tween(t[j+4],belly[j],j<6?far.raised:j<9?mix(far.raised,near.raised,(j-5)/3):near.raised)
   const w=m.work||0
   if(w>0){
     // A cat shifts its shoulder blades around the ribs, leaving the haunch on the ground.
     // Back and nape form one arc which meets the cheek inside the head silhouette.
     const n=z.head(-58,10),front=z.head(34,25)
     const x=clamp(109+.32*(n[0]-146),83,136),y=201+.59*m.sy
     const chest=clamp(244+(m.sx-35)*.44,226,261)
     const load=clamp(m.dy*.25,-4,12)
     const lower=[
       n,[n[0]-4,n[1]+19],[x+18,y-15],[x,y],
       [x-18,y+15],[72,235+load],[72,267],
       [72,301],[91,319],[125,321],
       [138,322],[151,322],[159,322],
       [174,322],[181,321],[193,319],
       [207,317],[216,312],[224,304],
       [236,292],[chest,279],[chest,253],
       [chest,236],[chest-2,220],[chest-1,210],
       [chest,200],[front[0]-3,front[1]+13],front,
       z.head(30,9),z.head(32,3),z.head(33,-3),z.head(32,-22),z.head(-46,-21),n]
     for(let j=0;j<t.length;j++)t[j]=tween(t[j],lower[j],w)
   }
   return new Path2D(contour(t))
 }
 function render(g,d,u,original=false){
   const M0=g.getTransform()
   const targets=['fr','fl'].map(key=>paw(d,u,key))
   Flow.body(g,d,u,targets,original)
   Flow.desk(g,d)
   const {m,air}=u,{p,o,pr,base,lid,mits,bmode}=d,edge=rimWidth(d.edge,1.5)
   if(!original&&Flow.live)Lull.carry(m)
   const a=anatomy(m),head=new Path2D(a.outline)
   const touch=([x,y])=>[(x-O)*K,(y-G)*K+air]
   const H=touch(a.head(0,0))
   const world=g.getTransform(),p0=world.transformPoint({x:H[0],y:H[1]})
   const mult=g.canvas.width/286
   const track=q=>{const [x,y]=touch(q),c=world.transformPoint({x,y});return [(c.x-g.canvas.width/2)/mult,(c.y-g.canvas.height/2)/mult]}
   const arms=u.arms||targets
   for(const arm of arms)arm.path=shapeLeg(a,m,arm)
   const rise=m.stand||0,low=m.fold||0
   if(rise||low){
     const weight=lim(rise+low)
     for(let i=4;i<28;i++){
       const q=a.torso[i],back=smooth((q[0]-165)/85)
       const push=(1-back)*Math.min(1,(q[1]-200)/90)
       q[0]+=back*(12*rise+5*low)-15*rise*push
       q[1]+=low*(1-rise*back)*Math.max(0,320-q[1])*.26-34*rise*back-28*rise*smooth((q[0]-133)/67)*(1-back)*smooth((q[1]-252)/54)
     }
     for(const arm of arms)arm.raised*=1-weight
   }
   const body=core(a,m,arms)
   if(rise>0){
     const hip=new Path2D(),z=304-38*rise
     hip.moveTo(208,z-21);hip.bezierCurveTo(235,z+14,189,319,218,321)
     hip.bezierCurveTo(249,326,247,310,254,z-19);hip.closePath()
     body.addPath(hip)
   }
   let tail=new Path2D(a.tail),tip=[300+m.tx,256+m.ty],root=[236,265]
   // The tail follows the pelvis around the far side, never behind the keys.
   const twist=m.work||0
   if(twist>0){
     const arc=1-2*smooth((twist-.06)/.94),dx=48*(1-arc)
     const offset=222*(1-arc)-dx
     const bend=15*twist+12*Math.sin(twist*pi)
     let q=new Path2D()
     if(Math.abs(arc)>.003)q.addPath(tail,new DOMMatrix([arc,0,0,1,offset,bend]))
     tail=q;tip=[tip[0]*arc+offset,tip[1]+bend];root=[root[0]*arc+offset,root[1]+bend]
   }
   const tuck=lim(o.tuck||0)
   if(tuck>0){
     let z=new Path2D(),v=1-.87*tuck
     z.addPath(tail,new DOMMatrix([v,0,0,1,241*(1-v),0]));tail=z;tip[0]=241+v*(tip[0]-241)
   }
   const diving=o.dive||0
   let trail=null
   if(diving>0&&o.chain){
     const q=o.chain.map(pr),z=new Path2D()
     for(let i=0;i<q.length;i++){
       const t=i/(q.length-1),v=smooth(diving),[x,y]=q[i]
       const pos=tween([236+64*t,265+10*t-19*t*t],[O+x/K,G+(y-air)/K],v)
       if(!i)z.moveTo(...pos);else z.lineTo(...pos)
       tip=pos
     }
     trail=z
   }
   const wrap=m.sweepFoot||0
   let across=null
   if(wrap>.0001){
     const q=smooth(wrap/.78), r=smooth((wrap-.13)/.87)
     const arc=new Path2D()
     const end=tween(tip,[147,328],r)
     end[0]+=25*Math.sin(r*pi)
     end[1]+=22*Math.sin(r*pi)
     arc.moveTo(236,265)
     arc.bezierCurveTo(262+q*18,272+q*13,282+q*16,261+82*q,end[0],end[1])
     trail=arc;tip=end;across=pelt?fromBend([236,265],[262+q*18,272+q*13],[282+q*16,261+82*q],end):arc
   }
   Seat.tip=touch(tip)
   const local=M0.inverse().multiply(world)
   const wrist=v=>{
     const [x,y]=touch([v.x,v.y])
     const at=local.transformPoint({x,y})
     return [at.x,at.y]
   }
   api.position={head:H,top:touch(a.head(0,-65)),paws:{fl:wrist(arms[1]),fr:wrist(arms[0])}}
   if(Flow.live)api.hits={head:track(a.head(0,0)),earL:track(a.ears[0]),earR:track(a.ears[1]),tail:track(tip),full:true}
   const under=pelt&&jaw.map(([at,,alpha])=>[at,pelt.body.shade,alpha])
   const start=()=>{g.save();g.scale(K,K);g.translate(-O,-G+air/K);g.lineCap=g.lineJoin='round'}
   start()
   const fill=(path,c)=>{g.fillStyle=c;g.fill(path)}
   const linear=(x,y,xx,yy,c)=>gradient(g.createLinearGradient(x,y,xx,yy),c)
   const radial=(x,y,r,c)=>gradient(g.createRadialGradient(x,y,0,x,y,r),c)
   const pool=(x,y,w,h,power=1,stops=dark)=>{
     if(power<=.001)return
     g.save();g.globalAlpha*=lim(power)
     g.translate(x,y-air/K);g.scale(w,h);g.fillStyle=radial(0,0,1,stops)
     g.fillRect(-1,-1,2,2);g.restore()
   }
   const contact=amount=>{
     if(o.shade===0||o.shadow===0&&!d.base&&u.work<=.25)return
     const light=(o.shade??1)*(1-.7*lim(-air/23))*(frameDark||edge?1.5:1)*amount
     pool(186,321,121,23,light);pool(151,328,82,16,light)
     pool(216,321,66,12,light);pool(mix(a.tailX,tip[0],twist),313,53,12,a.tailShade*light)
     pool(219,320.4,49,5.8,.7*light,ground)
     for(const v of arms)pool(v.x,v.groundY+20.5,32,6.3,(1-v.raised)*light,ground)
     if(base)pool(241,340,112,27,.6*light)
   }
   const white=edge/K
   const unfold=Flow.ground(g,[tail,body,...arms.map(l=>l.path)],a.head(0,0),white,coat,contact)
   if(white){
     g.strokeStyle=rimColour();g.lineWidth=2*white
     if(!trail)g.stroke(tail)
     else {g.lineWidth=34+white*2;g.stroke(trail);g.lineWidth=white*2}
     for(const r of [body,head,...arms.map(l=>l.path)])g.stroke(r)
   }
   const fore=(v,over=false)=>{
     if(pelt){
       g.save();g.clip(body);g.lineWidth=3.4;g.globalAlpha*=.5;g.strokeStyle=pelt.line;g.stroke(v.path);g.restore()
       fill(v.path,legPaint(g,pelt,v.near?'left':'right',[v.x,v.y+3],29));return
     }
     const c=v.near?paintNear:paintFar
     if(v.k<1)fill(v.path,v.near?linear(151,238,160,335,c):linear(109,240,115,335,c))
     if(v.k>0){
       g.save();g.globalAlpha*=over?1:v.k
       fill(v.path,linear(v.x-10,v.y-84,v.x,v.y+18,[[0,'101115'],[.46,'14151a'],[.78,'1b1c22'],[1,over?'25262f':'0c0d11']]))
       g.restore()
     }
   }
   function shade(path,def,opacity,stops,r){
     g.save();g.clip(path);g.globalAlpha*=lim(opacity)
     g.translate(def[0],def[1]);g.rotate(def[2]);g.scale(def[3],def[4])
     g.fillStyle=radial(0,0,r,stops);g.fillRect(-r,-r,2*r,2*r);g.restore()
   }
   function coat(){
     const brush=pelt?tailPaint(g,pelt,tip,root,19):linear(260-165*twist,267,312-246*twist,256+24*twist,paintTail)
     if(trail){g.strokeStyle=brush;g.lineWidth=34;g.stroke(trail)}
     else fill(tail,brush)
     if(pelt)paintTorso(g,pelt,body,{hip:[232-97*(m.work||0),280],chest:[(a.C[0]+a.join[0])/2+24,a.join[1]-6]})
     else{
       fill(body,linear(162,165,177,333,paintBase))
       fill(body,radial(232-97*(m.work||0),280,62,paintThigh))
     }
     arms.forEach(l=>fore(l))
     if(pelt)shade(body,a.cast,a.contact*.5,under,1.36)
     else{
       shade(body,a.ambient,a.soft,shadow,2.12)
       shade(body,a.cast,a.contact,jaw,1.36)
     }
   }
   coat()
   if(base){g.restore();base();start()
     for(const v of arms.slice().reverse())if(v.k>.01){
       // The arm of a growing body unfolds from the paw that already is on the keys.
       g.save()
       if(unfold){g.translate(v.x,v.y);g.scale(unfold,unfold);g.translate(-v.x,-v.y)}
       if(v.key>.02){pool(v.x,v.keyY+20,26,6,.8*v.key*(1-lim((v.keyY-v.y)/18)),ground)}
       fore(v)
       if(v.key>.03){
         g.save();g.clip(v.path);g.translate(v.x,v.y)
         g.globalAlpha*=.88*v.key
         g.lineCap='round';g.lineWidth=2.75;g.strokeStyle=pelt?.toe||'#646d82'
         for(const h of [-6.6,5.3]){
           g.beginPath();g.moveTo(h-1,9);g.quadraticCurveTo(h,13,h,19);g.stroke()
         }
         g.restore()
       }
       g.restore()
     }
     if(!unfold)for(const v of arms)if(v.k>.03)shade(v.path,a.cast,a.contact*(pelt?.44:.87),under||jaw,1.36)
   }
   if(across){
     g.save()
     // The root stays behind the hip. Only the lower curl crosses the paws.
     const overlay=pelt?tailPaint(g,pelt,tip,root,19):linear(245,284,245,336,[[0,'16171b',0],[.31,'15161a',0],[.63,'1f2027'],[1,'14151a']])
     g.strokeStyle=overlay;g.lineWidth=34;g.stroke(across)
     g.restore()
   }
   if(unfold){
     g.restore();start()
     if(white){g.lineWidth=2*white;g.strokeStyle=rimColour();g.stroke(head)}
   }
   fill(head,pelt?.fur||'#0b0b0e')
   const E=Rig.eyeOf(o.eye,p)
   const smile=bmode?o.face.every(v=>Math.abs(v.w-33)<.01&&Math.abs(v.h-10.4)<.01&&Math.abs(v.curve-13)<.01):
     [0,1].every(j=>Math.abs(E['w'+j]-33)<.01&&Math.abs(E['h'+j]-10.4)<.01&&Math.abs(E['b'+j]-13)<.01)
   const restSmile=smile&&!o.px&&!o.py&&(o.lid??1)>.995
   const settleFace=restSmile?smooth((.36-Math.abs(m.yaw)-Math.abs(m.pitch)*.3)/.36):0
   // 两种模式使用同一帧的眼形数据与绘制函数。只改面部的投影位置。
   const yaw=m.yaw-.90,up=m.pitch-.06
   const focus=lim(.92*u.work+.1*Math.abs(u.turn||0)), gaze=clamp((u.turn||0)*1.1,-.37,.94)
   const aim=17.8*yaw+20*gaze+focus*(7+6*gaze)
   const dip=11-12.5*up+focus*lim(.27-.74*up)*18
   const vertical=dip<16?dip:16+9.8*Math.tanh((dip-16)/9.8)
   const room=15-4.8*smooth((vertical-15)/11)
   const pivot=Math.abs(aim)<13?aim:Math.sign(aim)*(13+room*Math.tanh((Math.abs(aim)-13)/room))
   const project=(x,y)=>{
     // The head's local X axis points towards the cat's left. Project in
     // that same orientation when seated, including a one-sided wink.
     x=-x
     const x1=pivot+x*1.28*(1-.064*yaw*yaw)
     const y1=vertical+x*.032*yaw-(y+5)*1.32
     return [...a.head(x1,y1),1]
   }
   // Every cat's eyes are drawn by the code below. A coat changes only their colour.
   if(pelt){const l=a.knots;paintMarks(g,pelt,{pos:project,clip:head,ears:[[l[8],l[12],l[3]],[l[24],l[20],l[29]]]})}
   if((original&&!u.resolve)||(restSmile&&settleFace>.999)){
     g.strokeStyle=eyeInk
     for(const [path,w] of a.eyes){g.lineWidth=w;g.stroke(new Path2D(path))}
   }else{
     api.project=project
     api.clip=head
     try{d.face()}finally{api.project=api.clip=null}
   }
   for(const v of arms)if(v.high>.02&&p.cover>.01){
     g.save();g.globalAlpha*=Math.min(1,p.cover*3)*v.high
     const {x,y}=v,r=22.5
     // The lifted elbow stays behind the chin. Only the folded wrist
     // and the paw turn in front of the cheek.
     const cuff=new Path2D(),left=v.near?1:-1
     const dy=clamp(239+m.sy-y,12,59)
     cuff.moveTo(x-r,y)
     cuff.bezierCurveTo(x-r,y-28,x+r,y-28,x+r,y)
     cuff.bezierCurveTo(x+r,y+13,x+left*10+19,y+dy,x+left*10,y+dy+3)
     cuff.bezierCurveTo(x+left*10-18,y+dy,x-r,y+17,x-r,y)
     const [upper,tip]=pelt?pelt.body[v.near?'left':'right'].map(c=>c.slice(1)):[]
     const c=pelt?linear(x,y-20,x+left*9,y+dy+3,[[0,tip],[.5,tip],[.62,upper],[.9,upper,.76],[1,upper,0]])
       :linear(x,y-20,x+left*9,y+dy+3,[[0,'252731'],[.44,'1a1c22'],[.9,'141519',.76],[1,'141519',0]])
     fill(cuff,c);g.restore()
   }
   g.restore();mits?.();lid?.();g.setTransform(M0)
   return {head,body,tail}
 }
 function paint(g,d){
   return render(g,d,perform(d))
 }
 function reply(g,t,dark,posture){
   const p={...Rig.POSE.sit},o={yaw:pi/2,eye:'smile'}
   const d={p,o,edge:dark?2.83:0,pr:a=>a,legs:{fr:{toe:[-13,3]},fl:{toe:[13,3]}}}
   g.save();g.translate(0,36);g.scale(.46,.46)
   render(g,d,{m:{...move(0,t*1000),...posture},air:0,work:0},true);g.restore()
   return api.hits
 }
 const api={reply,paint,project:null,clip:null}
 return api
})()

const Seat=(()=>{
 const max=Math.max,min=Math.min,cap=(v,a=0,b=1)=>min(b,max(a,v)),L=(a,b,k)=>a+(b-a)*k
 const ease=x=>(x=cap(x),x*x*(3-2*x))
 const active=()=>frameFull
 const accepts=(p,o)=>active() && !o.headOnly && !o.only && !o.v30 && (o.paired||o.seated||p.hf>=-28&&p.hu<48&&Math.abs(p.roll||0)<.15)
 function pose(p,o){
   const f=cap(1-max(0,p.ku-121)*.022), rise=(13+1*(o.paired?0:1))*f*(1-.81*(o.dive||0))
   return {...p,ku:p.ku+rise,cu:p.cu+4*f,lift:(p.lift||0)+(p.leap||0),_seat:true}
 }
 function draw(g,{p,o,head,face,pr,center,hip,chest,legs,tip,lift,edge,base,lid,mits,bmode}){
   if(Flow.live)api.frame={p,o,bmode,M:g.getTransform()}
   return One.paint(g,{p,o,head,face,pr,center,hip,chest,legs,lift,edge,base,lid,mits,bmode})
 }
 const api={pose,active,accepts,draw,tip:null}
 return api
})()


const Rig=(()=>{
const TAU=Math.PI*2, CAM=.42;                       // 俯视角
// Both backgrounds use the black coat. Only the outer rim changes.
const U=[0,.4,.76,1],skin=(id,name,fur,line,eye,tint,hole,cov,sw=fur)=>({id,name,fur,line,eye,tint,hole,cov,body:fur[3],sw:id==="ink"?"#1d1d1f":`radial-gradient(circle, ${sw.map((c,i)=>c+" "+U[i]*100+"%").join(", ")})`});
const SKINS=[
 skin("ink","极简黑白",Array(4).fill("#0B0B0E"),"#3E4452","#2E8EFF","#2E8EFF","#10275E","#8A95AB"),
];
const hex=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)),tone=(a,b,t)=>{const p=hex(a),q=hex(b);return "#"+p.map((v,i)=>Math.round(v+(q[i]-v)*t).toString(16).padStart(2,"0")).join("")};

const furAt=(f,u)=>{let i=0;while(i<2&&u>U[i+1])i++;return tone(f[i],f[i+1],Math.min(1,(u-U[i])/(U[i+1]-U[i])))};
/* 毛色：以 x,y 为中心往外，r0→r1 对应色带的 a→1。黑色是纯色 */
function coat(g,T,x,y,r0,r1,a=0){if(T.fur[0]===T.fur[3])return T.fur[0];const d=g.createRadialGradient(x,y,r0,x,y,r1);for(const u of[a,...U.filter(u=>u>a)])d.addColorStop((u-a)/(1-a),furAt(T.fur,u));return d}
const THEME={...SKINS[0],lap:"#C9D0DC",lapD:"#AEB7C6",edge:"#FFFFFF",shadow:"#2A3346",tongue:"#FF8298"};
const lerp=(a,b,t)=>a+(b-a)*t, clamp=(v,a,b)=>v<a?a:v>b?b:v;
const ss=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};

/* 基准姿势：f 前后 / u 高度 / r 左右 */
const STAND={hf:-42,hu:62,hr:31, arch:1, cf:28,cu:63,cr:30, tl:1,tr:1, kf:50,ku:114, hp:0,hy:0,hl:0,
 flf:33,flu:12,flr:-17, frf:33,fru:12,frr:17, blf:-48,blu:12,blr:-19, brf:-48,bru:12,brr:19,
 tp:1.86,tc:-.02,ty:0,tw:0,tb:.95,tk:1.15, roll:0,lift:0,k:0,sq:0, tq:0,ear:0,earL:0,earR:0, open:1,pup:.42, mouth:0,pad:0,cover:0};
const P=o=>({...STAND,...o});
const POSE={
 stand:STAND,
 sit:P({tl:1.32,tb:0,tk:0,hf:-22,hu:36,hr:37,arch:6,cf:12,cu:66,cr:29,kf:24,ku:118,flf:26,frf:26,flr:-13,frr:13,blf:6,brf:6,blr:-34,brr:34,tp:3.42,tc:0,ty:.15,tw:.4}),
 loaf:P({tl:1.2,tb:0,tk:0,hf:-32,hu:35,hr:36,arch:3,cf:20,cu:38,cr:34,kf:40,ku:80,flf:44,frf:44,flr:-15,frr:15,blf:-20,brf:-20,blr:-34,brr:34,tp:3.42,tc:0,ty:.15,tw:.4,open:.75}),
 sleep:P({tl:.94,tr:.78,tb:0,tk:0,hf:-34,hu:35,hr:36,arch:2,cf:22,cu:32,cr:31,kf:58,ku:47,hp:-.3,hl:.1,flf:50,frf:44,flr:-6,frr:14,blf:-8,brf:-8,blr:-10,brr:20,tp:3.5,tc:0,ty:-.12,tw:0,k:.024,ear:.2,open:0}),
 crouch:P({tb:.2,tk:-1.0,hf:-40,hu:46,hr:30,arch:-3,cf:26,cu:33,cr:27,kf:56,ku:66,hp:.06,flf:52,frf:44,blf:-36,brf:-46,tp:2.5,tc:.03,ear:.12,pup:.95}),
 stretch:P({tb:.8,tk:.9,hf:-34,hu:64,hr:29,arch:-9,cf:26,cu:31,cr:27,kf:50,ku:60,hp:.12,flf:92,frf:88,flr:-17,frr:17,blf:-42,brf:-42,tp:1.55,tc:.12,ear:.3,open:0}),
 rear:P({tb:.2,tk:-.9,hf:-22,hu:46,hr:36,arch:2,cf:4,cu:86,cr:30,kf:16,ku:136,hp:.1,flf:84,flu:110,flr:-62,frf:78,fru:100,frr:70,blf:-14,brf:-14,blr:-24,brr:24,tp:2.6,tc:-.1,pup:1,pad:1}),
 pounce:P({tb:.5,tk:-.7,hf:-44,hu:58,hr:29,arch:0,cf:30,cu:38,cr:27,kf:58,ku:72,flf:72,frf:72,flr:-16,frr:16,blf:-54,brf:-54,tp:1.9,tc:.12,pup:1})
};
const KEYS=Object.keys(STAND);
const mix=(a,b,t)=>{const o={};for(const k of KEYS)o[k]=lerp(a[k],b[k],t);return o};

/* 球的凸包（支撑函数采样），绕向一致，可直接合并 */
function hull(path,cs,n=44,sy=1){
  let first=true;
  for(let i=0;i<n;i++){const a=i/n*TAU,cx=Math.cos(a),cy=Math.sin(a);let m=-1e9,b=null;
    for(const c of cs){const s=c[0]*cx+c[1]*cy+c[2];if(s>m){m=s;b=c}}
    const x=b[0]+b[2]*cx,y=(b[1]+b[2]*cy)*sy;
    if(first){path.moveTo(x,y);first=false}else path.lineTo(x,y)}
  path.closePath()}

// The hull of two circles, for the links of a tube.
const RING=Array.from({length:22},(_,i)=>[Math.cos(i/22*TAU),Math.sin(i/22*TAU)]);
function capsule(path,a,b){for(let i=0;i<22;i++){const [x,y]=RING[i],c=b[0]*x+b[1]*y+b[2]>a[0]*x+a[1]*y+a[2]?b:a,X=c[0]+c[2]*x,Y=c[1]+c[2]*y;i?path.lineTo(X,Y):path.moveTo(X,Y)}path.closePath()}

const TAILN=18,TAILL=7.2;
/* 粗尾巴：从头到尾差不多一样粗，尾端是圆的 */
const TAILW={root:13,tip:12,len:7.5};
const tailR=u=>lerp(TAILW.root,TAILW.tip,ss(u));
function tailRest(p,mus){const o=[];for(let i=0;i<TAILN;i++){const u=i/(TAILN-1),j=u*9,s=mus?mus(u):[0,0],Q=lerp(lerp(2.75,1.75,ss(u/.3)),.55,ss((u-.26)/.16))+4.5*clamp((u-.42)/.58,0,1),e=p.tq*Q+(1-p.tq)*(p.tp+p.tc*j*(1+j*.05)+p.tb*(1-ss(u/.36))+p.tk*ss((u-.42)/.58))+s[1],fl=Math.abs(Math.cos(e));o.push([e,p.ty+p.tw*j+s[0]*fl,s[0]*(1-fl)])}return o}
function solve(p,o={}){
  const yaw=o.yaw||0,cam=o.cam??CAM,ca=Math.cos(cam),sa=Math.sin(cam),pit=o.pitch||0,hs=o.hs||1;
  const k=p.k+(o.bend||0),CU=46;
  const cy=Math.cos(yaw),syw=Math.sin(yaw),cp=Math.cos(pit),sp=Math.sin(pit),cr=Math.cos(p.roll),sr=Math.sin(p.roll);
  const sqU=1-p.sq,sqR=1+p.sq*.55;
  // 方向变换（不含弯曲）
  const dir=(f,u,r)=>{let f1=f*cp-u*sp,u1=f*sp+u*cp;const u2=u1*cr-r*sr,r2=u1*sr+r*cr;return [f1*cy-r2*syw,u2,f1*syw+r2*cy]};
  const bend=(f,r)=>{if(Math.abs(k)<1e-4)return [f,r,0];const a=k*f,R=1/k;return [Math.sin(a)*(R-r),R-Math.cos(a)*(R-r),a]};
  const pt=(f,u,r)=>{const b=bend(f,r*sqR);const d=dir(b[0],u*sqU-CU,b[1]);d[1]+=CU;return d};
  const pf=(f,u,r)=>{let F=f,R=r*sqR;if(Math.abs(p.k)>1e-4){const q=p.k*f,z=1/p.k;F=Math.sin(q)*(z-R);R=z-Math.cos(q)*(z-R)}const d=dir(F,u*sqU-CU,R);d[1]+=CU;return d};
  const all=[];
  const S=(q,r)=>{const s=[q[0],q[1],q[2],r];all.push(s);return s};
  const parts={body:[],tail:[],head:[],legs:{}};
  // 躯干
  const N=4,sp5=[];for(let i=0;i<=N;i++){const t=i/N;sp5.push(S(pt(lerp(p.hf,p.cf,t),lerp(p.hu,p.cu,t)+p.arch*4*t*(1-t),(p.lean||0)*t*.51),lerp(p.hr,p.cr,t)-4.5*4*t*(1-t)))}
  for(let i=0;i<N;i++)parts.body.push([sp5[i],sp5[i+1]]);
  // 头
  const hb=bend(p.kf,0),hc=S(pt(p.kf,p.ku,p.lean||0),1);all.pop();
  if(o.offerX){hc[0]+=o.offerX;hc[1]+=o.offerY}
  const hy=p.hy+hb[2]+(o.lookYaw||0),fc=Math.sin(yaw+hy),hp=p.hp+(o.lookPitch||0)+(o.comp===0?0:(.06+.2*fc)*Math.cos(p.roll)),hl=p.hl;
  const cY=Math.cos(hy),sY=Math.sin(hy),cP=Math.cos(hp),sP=Math.sin(hp),cL=Math.cos(hl),sL=Math.sin(hl);
  // 头部坐标 x 右 y 上 z 前
  const hd=(x,y,z)=>{const x1=x*cL+y*sL,y1=-x*sL+y*cL;const z2=z*cP-y1*sP,y2=z*sP+y1*cP;return dir(z2*cY-x1*sY,y2,z2*sY+x1*cY)};
  const hpnt=(x,y,z)=>{const d=hd(x*hs,y*hs,z*hs);return [hc[0]+d[0],hc[1]+d[1],hc[2]+d[2]]};
  const H=(x,y,z,r)=>S(hpnt(x,y,z),r*hs);
  // 头骨：一整颗椭球（内椭球 + 固定半径），任何角度轮廓都是连续圆弧；下半边略宽，脸颊更饱满
  const skull=[],R0=34;for(let la=-90;la<=90;la+=15){const a=la*Math.PI/180,m=Math.abs(la)===90?1:16;for(let i=0;i<m;i++){const b=i/m*TAU,y=Math.sin(a);
    skull.push(H(Math.cos(a)*Math.cos(b)*33*(1-.07*y),y*23+1,Math.cos(a)*Math.sin(b)*19,R0))}}
  parts.head.push(skull);parts.skullE={c:hpnt(0,1,0),ax:[hd(33*hs,0,0),hd(0,23*hs,0),hd(0,0,19*hs)],R:R0*hs};
  for(const s of[-1,1]){const e=clamp(p.ear+(s<0?p.earL:p.earR),-.3,1.2);
    const tx=lerp(47,72,e),ty=lerp(80,36,e),tz=lerp(-7,-32,Math.max(0,e));
    const b1=H(s*13,38,9,5.4),b2=H(s*58,8,8,5.4),b3=H(s*37,20,-30,5.4);
    parts.head.push([b1,b2,b3,H(s*tx,ty,tz,5.4)])}
  const neck=S([lerp(sp5[N][0],hc[0],.62),lerp(sp5[N][1],hc[1],.62),lerp(sp5[N][2],hc[2],.62)],25);
  parts.body.push([sp5[N],neck]);
  // 腿
  const leg=(n,front,s)=>{const F=p[n+"f"],U=p[n+"u"],R=p[n+"r"];
    const tf=front?p.cf+3:p.hf-1,tu=(front?p.cu:p.hu)-(front?8:7),tr=s*(front?12:14);
    const L=front?50:50,d=Math.hypot(F-tf,U-tu,R-tr),slack=Math.max(0,L-d)*.62;
    const mf=(tf+F)/2+(front?-slack*.55:slack),mu=Math.max(12,(tu+U)/2+slack*.15),mr=(tr+R)/2+s*slack*.2;
    const cv=front&&U>60?p.cover:0,top=S(pt(tf,tu+cv*4,tr),front?lerp(20,13,cv):26),mid=S(pt(mf,mu,mr),front?lerp(12.5,11,cv):14),paw=S(pf(F,Math.max(U,-60),R),10.5+cv*4);
    // 爪尖：着地朝前，抬起顺着腿
    const g=clamp((U-14)/34,0,1),lx=(F-mf)/(d*.5+1),lu=(U-mu)/(d*.5+1);
    const toe=S(pf(F+lerp(7,lx*8,g),U+lerp(-1,lu*8,g),R),11+cv*4.5);
    parts.legs[n]={h:[[top,mid],[mid,paw],[paw,toe]],toe,paw,mid,top,dir:dir(...(()=>{const l=Math.hypot(F-mf,U-mu)||1;return [Math.max(.2,(F-mf)/l),.25+(U-mu)/l*.3,0]})()),up:g}};
  leg("fl",1,-1);leg("fr",1,1);leg("bl",0,-1);leg("br",0,1);
  // 尾巴
  // 尾巴：按每节角度往后接；只跟尾根走，不吃身体转弯时的弯曲
  const NT=TAILN,tk0=1-(o.tuck||0),L=TAILW.len*p.tl*lerp(.12,1,tk0),A=o.tail||tailRest(p),rad=i=>lerp(5,tailR(i/NT),tk0)*p.tr;let tf=p.hf-p.hr*.72,tu=p.hu+p.hr*.32,tr=0;
  const kb=(f,u,r)=>{let F=f,R=r*sqR;if(Math.abs(p.k)>1e-4){const q=p.k*f,z=1/p.k;F=Math.sin(q)*(z-r);R=z-Math.cos(q)*(z-r)}const d=dir(F,u*sqU-CU,R);d[1]+=CU;return d};
  const r0=pt(tf,tu,tr),b0=kb(tf,tu,tr),tp=[[...r0,rad(0)]];
  for(let i=1;i<=NT;i++){const [e,y,la]=A[i-1],cl=Math.cos(la);
    tf+=Math.cos(e)*Math.cos(y)*L*cl;tu+=Math.sin(e)*L*cl;tr+=(-Math.cos(e)*Math.sin(y)*cl+Math.sin(la))*L;
    if(!p.roll&&!pit)tu=Math.max(tu,7+(rad(i)-7)*.8);const q=kb(tf,tu,tr);tp.push([q[0]-b0[0]+r0[0],q[1]-b0[1]+r0[1],q[2]-b0[2]+r0[2],rad(i)])}
  for(const q of tp)all.push(q);for(let i=1;i<tp.length;i++)parts.tail.push([tp[i-1],tp[i]]);
  // 翻滚时自动贴地
  let dy=p.lift;if(Math.abs(p.roll)>.02||Math.abs(pit)>.02){let m=1e9;for(const s of all)m=Math.min(m,s[1]-s[3]);const w=Math.min(1,Math.max(Math.abs(p.roll),Math.abs(Math.sin(pit/2))*3));dy-=m*w}
  const pr=q=>[q[0],-(q[1]+dy)*ca+q[2]*sa];
  return {p,o,parts,all,pr,hc,hd,hs,hpnt,ca,sa,dy,dir,
    depth:q=>q[2]*ca+q[1]*sa, tip:tp[NT]};
}

/* 把投影后的部件融成一条连续轮廓：局部距离场 → 平滑并集 → 等值线 */
const ST=2.5;let bufA=new Float32Array(0),bufB=bufA,bufT=bufA;
const smin=(a,b,k)=>{const h=k-Math.abs(a-b);return h>0?Math.min(a,b)-h*h/(4*k):Math.min(a,b)};
function curve(q,n){const o=[];for(let i=0;i<q.length-1;i++){const a=q[Math.max(0,i-1)],b=q[i],c=q[i+1],d=q[Math.min(q.length-1,i+2)];for(let k=0;k<n;k++){const t=k/n,t2=t*t,t3=t2*t;o.push([0,1,2].map(j=>.5*(2*b[j]+(c[j]-a[j])*t+(2*a[j]-5*b[j]+4*c[j]-d[j])*t2+(3*b[j]-a[j]-3*c[j]+d[j])*t3)))}}o.push(q.at(-1));return o}
function blend(sk,ears,torso,limbs,headOnly){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;const eat=(x,y,r)=>{x0=Math.min(x0,x-r);y0=Math.min(y0,y-r);x1=Math.max(x1,x+r);y1=Math.max(y1,y+r)};
  eat(sk.x,sk.y,Math.max(sk.a,sk.b));for(const e of ears.flat())for(const v of e.p)eat(v[0],v[1],e.r);for(const c of[torso,...limbs.map(l=>l.c)])for(const v of c)eat(...v);
  const PAD=9;x0-=PAD;y0-=PAD;const W=Math.ceil((x1+PAD-x0)/ST)+1,H=Math.ceil((y1+PAD-y0)/ST)+1,N=W*H;
  if(bufA.length<N){bufA=new Float32Array(N*1.4);bufB=new Float32Array(N*1.4);bufT=new Float32Array(N*1.4)}
  const A=bufA,B=bufB,T=bufT;A.fill(99,0,N);B.fill(99,0,N);
  const box=(ax,ay,bx,by,r)=>{const m=r+14;return [Math.max(0,((Math.min(ax,bx)-m-x0)/ST)|0),Math.max(0,((Math.min(ay,by)-m-y0)/ST)|0),Math.min(W-1,Math.ceil((Math.max(ax,bx)+m-x0)/ST)),Math.min(H-1,Math.ceil((Math.max(ay,by)+m-y0)/ST))]};
  const join=(u,b)=>[Math.min(u[0],b[0]),Math.min(u[1],b[1]),Math.max(u[2],b[2]),Math.max(u[3],b[3])];
  // Each part is measured, and its scratch field cleared, only as far as it can reach.
  const wipe=(D,u)=>{for(let j=u[1];j<=u[3];j++)D.fill(99,j*W+u[0],j*W+u[2]+1)};
  const chain=(D,c)=>{let u=[W,H,0,0];const at=[];for(let i=1;i<c.length;i++)u=join(u,at[i]=box(c[i-1][0],c[i-1][1],c[i][0],c[i][1],Math.max(c[i-1][2],c[i][2])));
    if(D===T)wipe(T,u);
    for(let i=1;i<c.length;i++){const [ax,ay,ar]=c[i-1],[bx,by,br]=c[i],dx=bx-ax,dy=by-ay,l=dx*dx+dy*dy||1e-6,b=at[i];
      for(let j=b[1];j<=b[3];j++){const py=y0+j*ST-ay;for(let i2=b[0];i2<=b[2];i2++){const px=x0+i2*ST-ax;let t=(px*dx+py*dy)/l;t=t<0?0:t>1?1:t;const ex=px-dx*t,ey=py-dy*t,d=Math.sqrt(ex*ex+ey*ey)-ar-(br-ar)*t,q=j*W+i2;if(d<D[q])D[q]=d}}}return u};
  if(!headOnly){chain(A,torso);
  for(const l of limbs){const u=chain(T,l.c);for(let j=u[1];j<=u[3];j++)for(let i=u[0];i<=u[2];i++){const q=j*W+i;A[q]=smin(A[q],T[q],l.k)}}
  }
  // 头：椭圆 + 耳朵
  // Further than 24 from the skull the field no longer bends any outline.
  const c=Math.cos(sk.t),sn=Math.sin(sk.t);let near=box(sk.x,sk.y,sk.x,sk.y,Math.max(sk.a,sk.b)+10);for(let j=near[1];j<=near[3];j++)for(let i=near[0];i<=near[2];i++){const px=x0+i*ST-sk.x,py=y0+j*ST-sk.y,u=(px*c+py*sn)/sk.a,v=(-px*sn+py*c)/sk.b,k0=Math.sqrt(u*u+v*v),du=u/sk.a,dv=v/sk.b,k1=Math.sqrt(du*du+dv*dv);B[j*W+i]=k1<1e-6?-Math.min(sk.a,sk.b):k0*(k0-1)/k1}
  for(const g3 of ears){const T3=T;let U=[W,H,0,0];const at=g3.map(({p:[p,q,w],r})=>box(Math.min(p[0],q[0],w[0]),Math.min(p[1],q[1],w[1]),Math.max(p[0],q[0],w[0]),Math.max(p[1],q[1],w[1]),r));for(const u of at)U=join(U,u);wipe(T3,U);near=join(near,U);for(const [m3,e] of g3.entries()){const [p,q,w]=e.p,u=at[m3],E=[[p,q],[q,w],[w,p]],sg=Math.sign((q[0]-p[0])*(w[1]-p[1])-(q[1]-p[1])*(w[0]-p[0]))||1;
    for(let j=u[1];j<=u[3];j++)for(let i=u[0];i<=u[2];i++){const X=x0+i*ST,Y=y0+j*ST;let m=1e9,inn=true;for(let n=0;n<3;n++){
        const a=E[n][0],z=E[n][1],dx=z[0]-a[0],dy=z[1]-a[1],px=X-a[0],py=Y-a[1];
        let t=(px*dx+py*dy)/(dx*dx+dy*dy||1e-6);t=t<0?0:t>1?1:t;
        const ex=px-dx*t,ey=py-dy*t; m=Math.min(m,ex*ex+ey*ey);if((dx*py-dy*px)*sg<0)inn=false
      }
      const d=(inn?-1:1)*Math.sqrt(m)-e.r,k=j*W+i;if(d<T3[k])T3[k]=d}}
    for(let j=U[1];j<=U[3];j++)for(let i=U[0];i<=U[2];i++){const k=j*W+i;B[k]=smin(B[k],T3[k],7)}}
  const head=trace(B,W,H,x0,y0);if(headOnly)return {head};for(let j=near[1];j<=near[3];j++)for(let i=j*W+near[0],end=j*W+near[2];i<=end;i++)A[i]=smin(A[i],B[i],8);
  return {head,all:trace(A,W,H,x0,y0),box:[x0,y0,x1+PAD,y1+PAD]}}
/* 行进方块，连成闭合曲线 */
let follow=new Int32Array(0),order=follow,ptX=new Float64Array(0),ptY=ptX,ringX=ptX,ringY=ptX;
function trace(F,W,H,x0,y0){
  if(follow.length<2*W*H){const n=Math.ceil(2.8*W*H);follow=new Int32Array(n).fill(-1);order=new Int32Array(n);ptX=new Float64Array(n);ptY=new Float64Array(n);ringX=new Float64Array(n);ringY=new Float64Array(n)}
  let count=0;
  // A crossing on the top (v=0) or left (v=1) side of a cell. Two cells share it and find the same point.
  const e=(i,j,v)=>{const q=j*W+i,id=q*2+v,a=F[q],b=v?F[q+W]:F[q+1],t=a/(a-b);if(v){ptX[id]=x0+i*ST;ptY[id]=y0+(j+t)*ST}else{ptX[id]=x0+(i+t)*ST;ptY[id]=y0+j*ST}return id};
  const l=(a,b)=>{follow[a]=b;order[count++]=a};
  for(let j=0;j<H-1;j++){let q=j*W,c=(F[q]<0?2:0)|(F[q+W]<0?4:0);for(let i=0;i<W-1;i++,q++){c=(c&2?1:0)|(c&4?8:0)|(F[q+1]<0?2:0)|(F[q+W+1]<0?4:0);if(!c||c===15)continue;
    const T=()=>e(i,j,0),R=()=>e(i+1,j,1),B=()=>e(i,j+1,0),L=()=>e(i,j,1);
    switch(c){case 1:l(L(),T());break;case 2:l(T(),R());break;case 3:l(L(),R());break;case 4:l(R(),B());break;case 5:l(L(),T());l(R(),B());break;case 6:l(T(),B());break;case 7:l(L(),B());break;case 8:l(B(),L());break;case 9:l(B(),T());break;case 10:l(T(),R());l(B(),L());break;case 11:l(B(),R());break;case 12:l(R(),L());break;case 13:l(R(),T());break;case 14:l(T(),L());break}}}
  const P=new Path2D();for(let s=0;s<count;s++){let k=order[s],n=0;while(follow[k]>=0){ringX[n]=ptX[k];ringY[n++]=ptY[k];const to=follow[k];follow[k]=-1;k=to}if(n<4)continue;let ar=0;for(let i=0;i<n;i++){const z=(i+1)%n;ar+=ringX[i]*ringY[z]-ringX[z]*ringY[i]}if(Math.abs(ar)<420)continue; // 填掉部件之间的小白洞
    // 轻微平滑后用中点二次曲线
    const mx=i=>(ringX[(i+n-1)%n]+2*ringX[i]+ringX[(i+1)%n])/4,my=i=>(ringY[(i+n-1)%n]+2*ringY[i]+ringY[(i+1)%n])/4;
    let ax=mx(0),ay=my(0);P.moveTo((mx(n-1)+ax)/2,(my(n-1)+ay)/2);for(let i=0;i<n;i++){const z=(i+1)%n,bx=mx(z),by=my(z);P.quadraticCurveTo(ax,ay,(ax+bx)/2,(ay+by)/2);ax=bx;ay=by}P.closePath()}
  return P}

function draw(g,p,o={}){

  const sit=Seat.accepts(p,o)
  ;[p,o]=Flow.face(g,p,o,false,sit)
  if(sit)p=Seat.pose(p,o)
  const T={...THEME,...o.theme},s=solve(p,o),{pr,parts}=s,sc=o.scale||1,edge=rimWidth(o.edge??4.2,3.2);
  if(pelt)Object.assign(T,{fur:Array(4).fill(pelt.body.torso),line:pelt.line,cov:pelt.toe,edge:frameDark?T.edge:rimColour()});
  if(o.v30&&o.plant)o.plant(s);
  const c2=q=>{const v=pr(q);return [v[0],v[1],q[3]]};
  const path=hs=>{const d=new Path2D();for(const h of hs)hull(d,h.map(c2),h.length>9?110:h.length>3?56:34);return d};
  g.save();g.scale(sc,sc);g.lineJoin=g.lineCap="round";
  if(!sit)Flow.head(g,pr(s.hc),false,o.only!=="head")
  // 影子：同一副骨架投到地面
  const lap=o.lap&&o.lap.k>.02?laptop(s,T,o.lap):null;
  if(o.shadow!==0&&!sit){const d=new Path2D(),gs=q=>{const y=Math.max(0,q[1]+s.dy);return [q[0]+y*.16+2,q[2]+y*.03+2,q[3]*.8]};
    for(const h of [...parts.body,...parts.tail,parts.head[0],...parts.head.slice(1),...Object.entries(parts.legs).flatMap(([n,l])=>p.cover>.3&&n[0]==='f'&&l.up>.8?[]:l.h)])hull(d,h.map(gs),26,s.sa);
    if(lap)hull(d,lap.ground,26,s.sa);
    g.save();g.globalAlpha*=(o.shadow??.17);const M=g.getTransform(),gap=g.canvas.width+1024;
    g.shadowColor=T.shadow;g.shadowBlur=10*sc*(o.dpr||1);g.shadowOffsetX=gap;
    g.setTransform(M.a,M.b,M.c,M.d,M.e-gap,M.f);
    g.fillStyle=T.shadow;g.fill(d);g.restore()}
  const E=parts.skullE,ec=pr(E.c),eo=pr([0,0,0]),ex=E.ax.map(v=>{const q=pr(v);return [q[0]-eo[0],q[1]-eo[1]]});
  let mx=0,my=0,mz=0;for(const v of ex){mx+=v[0]*v[0];my+=v[1]*v[1];mz+=v[0]*v[1]}
  const tr=(mx+my)/2,dt=Math.sqrt(((mx-my)/2)**2+mz*mz),sk={x:ec[0],y:ec[1],t:.5*Math.atan2(2*mz,mx-my),a:Math.sqrt(tr+dt)+E.R,b:Math.sqrt(Math.max(0,tr-dt))+E.R};
  const ears=[];for(const h of parts.head.slice(1)){const [b1,b2,b3,t]=h.map(c2),r=t[2];ears.push([{p:[b1,b2,t],r},{p:[b1,b3,t],r},{p:[b3,b2,t],r}])}
  if(sit){
    if(o.dive)o={...o,chain:[parts.tail[0][0],...parts.tail.map(h=>h[1])]}
    const head=blend(sk,ears,[],[],true).head,H=pr(s.hc),L=parts.legs
    Seat.draw(g,{p,o,edge:o.edge??4.2,pr,head,face:()=>face(g,s,T,head),center:s.hc,hip:parts.body[0][0],chest:parts.body[3][1],legs:L,tip:s.tip,lift:s.dy,
      base:lap?()=>{g.fillStyle=T.lapD;g.fill(lap.base);g.fillStyle='#8E98AA';lap.keys.forEach(k=>g.fill(k))}:null,
      lid:lap?()=>{g.fillStyle=T.lap;g.fill(lap.lid);g.fillStyle=T.tint;g.fill(lap.dot)}:null,
      mits:null})
    g.restore()
    const {head:pos,top,paws}=One.position
    const scale=q=>q.map(v=>v*sc)
    return {head:scale(pos),top:scale(top),paws:{fl:scale(paws.fl),fr:scale(paws.fr)}}
  }
  const L=parts.legs,tc=curve([parts.tail[0][0],...parts.tail.map(h=>h[1])].map(c2),2),lc={};for(const k in L)lc[k]=curve([L[k].top,L[k].mid,L[k].paw,L[k].toe].map(c2),3);
  const tq=[parts.body[0][0],...parts.body.map(h=>h[1])].map(c2);
  const tube=c=>{const d=new Path2D();for(let i=1;i<c.length;i++)capsule(d,c[i-1],c[i]);return d};
  const {head,all:everything,box:extent}=blend(sk,ears,tq,[...Object.values(lc).map(c=>({c,k:9})),{c:tc,k:11}],o.only==="head");
  // 深色中心跟着脸走，白眼睛落在深的地方
  const fp=pr(s.hpnt(0,-4,50)),HF=T.body=coat(g,T,lerp(sk.x,fp[0],.55),lerp(sk.y,fp[1],.55),0,sk.a*1.2);
  if(o.only==="head"||(!lap&&Flow.stride(g,everything,pr(s.hc),edge,T.body))){if(edge){g.strokeStyle=T.edge;g.lineWidth=edge*2;g.stroke(head)}g.fillStyle=pelt?.fur||T.body;g.fill(head);face(g,s,T,head);g.restore();const q=pr(s.hc);return {head:[q[0]*sc,q[1]*sc],top:[pr(s.hpnt(0,58,0))[0]*sc,pr(s.hpnt(0,58,0))[1]*sc]}}
  T.body=coat(g,T,sk.x,sk.y,sk.a*.7,sk.a*2.3,.4);
  const tail=tube(tc);const torso=tube(tq),legP={};for(const k in lc)legP[k]=tube(lc[k]);
  if(edge){g.strokeStyle=T.edge;g.lineWidth=edge*2;g.stroke(everything)}
  g.fillStyle=T.body;g.fill(everything);
  const skin=pelt&&dress(g,{tail,torso,legs:legP,head,tip:pr(s.tip),back:pr(parts.tail.at(-3)[0]),hip:pr(parts.body[0][0]),chest:pr(parts.body[3][1]),toes:Object.fromEntries(Object.keys(L).map(k=>[k,pr(L[k].toe)]))});
  // 内部结构线：只在部件互相遮挡处出现
  // On a canvas that holds only the cat, what is painted already bounds the line, without the cost of a clip.
  const over=(top,under,fade,fill)=>{g.save();if(o.alone)g.globalCompositeOperation="source-atop";else{const c=new Path2D();under.forEach(u=>c.addPath(u));g.clip(c)}g.lineWidth=2.2;g.strokeStyle=fade||T.line;g.stroke(top);g.restore();if(skin){skin(top);return}g.fillStyle=top===head?HF:T.body;g.fill(top);if(fill&&HF!==T.body){g.save();g.clip(head);g.fillStyle=HF;g.fill(top);g.restore();g.fillStyle=fill;g.fill(top)}};
  const legLine=k=>{const l=L[k],a=pr(l.toe),b=pr(l.top),gr=g.createLinearGradient(a[0],a[1],b[0],b[1]);gr.addColorStop(0,T.line);gr.addColorStop(l.up>.4?.7:.42,T.line+(l.up>.4?"cc":"66"));gr.addColorStop(l.up>.4?1:.75,T.line+"00");return gr};
  const tailLine=()=>{const a=pr(parts.tail[0][0]),b=pr(parts.tail[6][1]),gr=g.createLinearGradient(a[0],a[1],b[0],b[1]);gr.addColorStop(0,T.line+"00");gr.addColorStop(.35,T.line+"00");gr.addColorStop(1,T.line);return gr};
  // 举到脸前的爪子：越往爪尖越亮，靠身体那头融进去
  const raised=(k,solid)=>{if(T.fur[0]===T.fur[3])return T.body;const a=pr(L[k].toe),b=pr(L[k].top),R=L[k].toe[3],m=furAt(T.fur,.5),r1=Math.max(Math.hypot(a[0]-b[0],a[1]-b[1])*(solid?1:.75),R*2.4),d=g.createRadialGradient(a[0],a[1],R*.6,a[0],a[1],r1);d.addColorStop(0,T.fur[3]);d.addColorStop(.45,furAt(T.fur,.72));d.addColorStop(1,solid?m:m+"00");return d};
  const cover=k=>{const l=L[k],a=pr(l.toe),b=pr(l.top),R=l.toe[3];let dx=a[0]-b[0],dy=a[1]-b[1]-14;const m=Math.hypot(dx,dy)||1;dx/=m;dy/=m;
    const e=Math.max(m,R*.7),gr=g.createLinearGradient(a[0]+dx*R,a[1]+dy*R,a[0]-dx*e,a[1]-dy*e),C=T.cov;gr.addColorStop(0,C);gr.addColorStop(.5,C);gr.addColorStop(.97,C+"00");
    g.save();g.globalAlpha*=clamp((p.cover-.1)*2.5,0,1);g.lineWidth=5.2;g.strokeStyle=gr;g.stroke(legP[k]);g.restore();if(skin)skin(legP[k]);else{g.fillStyle=raised(k,1);g.fill(legP[k])}
    g.save();g.globalAlpha*=clamp((p.cover-.1)*2.5,0,1)*ss((-dy-.45)/.4);g.strokeStyle=C;g.lineWidth=2.4;for(const q of[-1,1]){const x=a[0]-dy*q*R*.34,y=a[1]+dx*q*R*.34;g.beginPath();g.moveTo(x+dx*R*.92,y+dy*R*.92);g.lineTo(x+dx*R*.42,y+dy*R*.42);g.stroke()}g.restore()};
  const hd=s.depth(s.hc),bd=s.depth(parts.body[1][0]),td=s.depth(parts.tail[8][1]);
  const fr=["fl","fr"].sort((a,b)=>s.depth(L[a].toe)-s.depth(L[b].toe)),bk=["bl","br"].sort((a,b)=>s.depth(L[a].toe)-s.depth(L[b].toe));
  const order=[];
  order.push({z:td,f:()=>over(tail,[torso,head,legP.bl,legP.br],tailLine())});
  order.push({z:o.workArm?9000:hd+14,f:()=>{over(head,[torso,tail,legP.fl,legP.fr,legP.bl,legP.br]);face(g,s,T,head)}});
  // A paw lifted by a step stays below the chin. Only one raised on purpose comes in front of the face.
  for(const k of fr){const step=o.steps?.includes(k),high=L[k].up>.35&&!step,low=s.depth(L[k].toe)-40;order.push({z:high?hd+14+((L[k].toe[2]+L[k].mid[2])/2-s.hc[2]):step?Math.min(low,hd+13):low,f:()=>{p.cover>.1&&L[k].up>.8?cover(k):L[k].up<.1||p.pad>.2||p.cover>.1?over(legP[k],[torso,legP[fr[0]],legP.bl,legP.br,...(high?[head]:[])],legLine(k),high?raised(k):0):skin?skin(legP[k]):L[k].up>.35&&(g.fillStyle=raised(k),g.fill(legP[k]));pads(g,s,T,L[k])}})}
  for(const k of bk)if(Math.abs(p.roll)>.5)order.push({z:s.depth(L[k].toe)+20,f:()=>{over(legP[k],[torso,tail],legLine(k));pads(g,s,T,L[k])}});
  if(lap){const rim=d=>{g.strokeStyle=T.edge;g.lineWidth=(frameDark?o.edge??4.2:edge)*2;g.stroke(d)},fz=Math.min(...fr.map(k=>s.depth(L[k].toe)-40));
    order.push({z:fz-.01,f:()=>{rim(lap.base);if(o.lap.open>.2)rim(lap.lid);g.fillStyle=T.lapD;g.fill(lap.base);g.fillStyle="#8E98AA";lap.keys.forEach(k=>g.fill(k))}});
    order.push({z:o.lap.open>.2?1e4:fz,f:()=>{g.fillStyle=T.lap;g.fill(lap.lid);g.fillStyle=T.tint;g.fill(lap.dot)}})}
  if(o.workArm)order.push({z:9500,f:()=>o.workArm(g,pr,L)});
  order.sort((a,b)=>a.z-b.z).forEach(q=>q.f());
  if(o.bones)bones(g,s);
  g.restore();
  const H=pr(s.hc);return {box:lap||o.workArm||o.bones?null:extent.map(v=>v*sc),head:[H[0]*sc,H[1]*sc],top:[pr(s.hpnt(0,58,0))[0]*sc,pr(s.hpnt(0,58,0))[1]*sc],paws:{fl:pr(L.fl.toe).map(v=>v*sc),fr:pr(L.fr.toe).map(v=>v*sc)}};
}

/* 花色按部位上色，轮廓和遮挡仍由骨架决定。返回的函数给一个部件重新上色 */
function dress(g,{tail,torso,legs,head,tip,back,hip,chest,toes}){
  const skins=new Map([[head,()=>pelt.fur],[tail,()=>tailPaint(g,pelt,tip,back,12)]]);
  for(const k in legs)skins.set(legs[k],()=>k[0]==="b"?pelt.body.haunch[0]:legPaint(g,pelt,k==="fl"?"left":"right",toes[k],19));
  const paint=path=>{g.fillStyle=skins.get(path)();g.fill(path)};
  paint(legs.bl);paint(legs.br);paintTorso(g,pelt,torso,{hip,chest,unit:.66});
  return paint;
}

/* 肉垫：抬爪、仰倒时露出来 */
function pads(g,s,T,l){
  const a=s.p.pad;if(a<.05||l.up<.3&&Math.abs(s.p.roll)<1.6)return;
  const face=Math.abs(s.p.roll)>1.6?1:l.dir[2]*s.ca+l.dir[1]*s.sa;if(face<.12)return;
  const c=s.pr(l.toe);g.save();g.globalAlpha*=a*clamp((face-.12)*4,0,1);g.fillStyle=pelt?.pad||T.eye;g.translate(c[0],c[1]);
  g.beginPath();g.ellipse(0,2.2,4.6,3.6,0,0,TAU);g.fill();
  for(const x of[-4.6,0,4.6]){g.beginPath();g.arc(x,-3.4-(x?0:1.4),1.75,0,TAU);g.fill()}g.restore()}

/* 眼睛：两颗实心胶囊，没有瞳孔。[宽, 高, 倾斜角, 弯] ×2，sp 两眼间距，dx/dy 整体偏移 */
const eye=(a,b,o={})=>({w0:a[0],h0:a[1],t0:a[2]||0,b0:a[3]||0,w1:b[0],h1:b[1],t1:b[2]||0,b1:b[3]||0,c:o.c||0,sp:o.sp||25,dx:o.dx||0,dy:o.dy||0});
const two=(w,h,t=0,b=0,o)=>eye([w,h,t,b],[w,h,-t,b],o);
const EYES={
 smile:two(33,10.4,0,13,{sp:28,dy:-1}),
 tiny:two(43,15,0,19,{sp:31,dy:2}),
 focus:two(17,25,0,0,{dy:-4}),
 alert:two(17,32),
 curious:eye([14,24,8],[19,35,8],{sp:26,dy:2}),
 confuse:eye([27,10.4,-10],[17,34,-6],{sp:27}),
 excite:two(27,38,0,0,{sp:28}),
 shy:two(14,21,0,0,{sp:24,dx:-5,dy:-2}),
 startle:two(29,42,0,0,{sp:30,dy:3}),
 laugh:two(30,10,-90,15,{sp:28,c:1}),
 ask:two(21,33,0,0,{sp:26,dy:2}),
 wink:eye([17,32],[33,10.4,0,13],{sp:27}),
 lick:two(30,9,0,-9,{sp:28,dy:-4}),
 sleep:two(31,8.6,0,-9,{sp:28,dy:-7})
};
const eyeFlip=e=>({...e,w0:e.w1,h0:e.h1,t0:-e.t1,b0:e.b1,w1:e.w0,h1:e.h0,t1:-e.t0,b1:e.b0,dx:-e.dx});
const EK=Object.keys(EYES.smile),eyeMix=(a,b,t)=>{const o={};for(const k of EK)o[k]=lerp(a[k],b[k],t);return o};
/* 没有指定表情时：平时笑眼，追和扑的时候睁开，困了合上 */
const autoEye=p=>{let e=eyeMix(EYES.smile,EYES.alert,ss((p.pup-.5)/.3));const c=1-ss((p.open-.1)/.55);return c>0?eyeMix(e,EYES.sleep,c):e};
const eyeOf=(v,p)=>!v?autoEye(p):typeof v==="string"?EYES[v]:v;

/* 每只耳朵取 [尖, 内根, 外根]，按画面从左到右 */
const earRoots=ears=>{const part=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t)];
  return ears.map(([inner,outer,,tip])=>[tip,part(inner,tip,.3),part(outer,tip,.25)]).reverse()};

/* 脸贴在头的椭球面上，转过去就看不见。花色与眼睛同一投影，先画花色，眼睛六只猫共用 */
function face(g,s,T,headPath){
  Flow.outline(g,headPath)
  // Only the playing cat turns all the way round.
  const round=s.o.v30&&!One.project;
  const p=s.p,A=67,B=57,C=53,V=[0,s.sa,s.ca],E=eyeOf(s.o.eye,p),lid=s.o.lid??1;
  const pos=(x,y,flat)=>{if(One.project)return One.project(x,y);const q=Math.max(0,1-(x/A)**2-(y/B)**2),z=C*Math.sqrt(q);
    const n=s.hd(x/A/A,y/B/B,z/C/C),nl=Math.hypot(...n),v=(n[1]*V[1]+n[2]*V[2])/nl;
    const w=s.hpnt(x,y,z),c=s.pr(w);if(v<0&&!flat){const h=s.pr(s.hc);c[0]+=(c[0]-h[0])*-v*1.6;c[1]+=(c[1]-h[1])*-v*1.6}return [c[0],c[1],v]};
  const shape=pts=>{const d=new Path2D();pts.forEach((q,i)=>{const c=pos(q[0],q[1]);i?d.lineTo(c[0],c[1]):d.moveTo(c[0],c[1])});d.closePath();return d};
  if(pelt&&!One.project)paintMarks(g,pelt,{pos,clip:headPath,ears:earRoots(s.parts.head.slice(1).map(h=>h.map(s.pr))),centre:round&&s.pr(s.hc)});
  g.save();g.clip(One.clip||headPath);
  const lx=(s.o.px||0)*5.5+E.dx,ly=(s.o.py||0)*5-4+E.dy;
  g.strokeStyle=eyeInk;g.lineCap=g.lineJoin="round";
  // At 0 the eye has closed to a line on the edge of the head. Past it the projection would open it again.
  for(const i of[0,1]){const cx=(i?1:-1)*E.sp+lx,o=pos(cx,ly);if(o[2]<(round?0:-.12))continue;
    // 标准胶囊整体贴在脸上那一点的切面上，转到侧面也不变形
    const D=5,x1=pos(cx-D,ly,round),x2=pos(cx+D,ly,round),y1=pos(cx,ly-D,round),y2=pos(cx,ly+D,round),w=E["w"+i],h0=E["h"+i],h=Math.max(Math.min(h0,7.5),h0*lid),
      // A round eye has no bend yet. It comes in as the eye gets wider than high.
      b=E["b"+i]*lerp(.1,1,lid)*ss((w-h)/14),r=Math.min(w,h)/2,L=Math.abs(w-h)/2,wide=w>=h,N=20;
    g.save();g.transform((x2[0]-x1[0])/D/2,(x2[1]-x1[1])/D/2,(y2[0]-y1[0])/D/2,(y2[1]-y1[1])/D/2,o[0],o[1]);g.rotate(E["t"+i]*Math.PI/180);
    // 横着的中线可以弯成笑眼（圆弧）或 ＞＜（折线，c=1），竖着的就是一颗胶囊
    g.beginPath();if(!wide){g.moveTo(0,-L);g.lineTo(0,L+.01)}
    else for(let k=0;k<=N;k++){const u=k/N*2-1,F=1.2,a=(Math.cos(u*F)-Math.cos(F))/(1-Math.cos(F)),x=lerp(Math.sin(u*F)/Math.sin(F),u,E.c)*L,y=b*(lerp(a,1-Math.abs(u),E.c)-.42);k?g.lineTo(x+.001,y):g.moveTo(x,y)}
    g.lineWidth=r*2;g.stroke();g.restore()}
  g.restore()}

/* 笔记本：和猫同一套投影。k 出现程度，open 屏幕开合 */
function laptop(s,T,L){
  const y=L.yaw??s.o.yaw??0,c=Math.cos(y),n=Math.sin(y),k=L.k,F0=L.f??42,D=deskModel.depth,HW=55,q=(f,u,r)=>{const F=F0+D/2+(f-D/2)*k,R=r*k;return s.pr([F*c-R*n,u*k-s.dy,F*n+R*c])};
  const poly=v=>{const d=new Path2D();v.forEach((p,i)=>i?d.lineTo(p[0],p[1]):d.moveTo(p[0],p[1]));d.closePath();return d};
  // 圆角矩形：在平面里取点再投影
  const rr=(fn,x0,x1,y0,y1,r)=>{const o=[];for(const [cx,cy,a]of[[x1-r,y1-r,0],[x0+r,y1-r,1],[x0+r,y0+r,2],[x1-r,y0+r,3]])for(let i=0;i<=5;i++){const t=(a+i/5)*Math.PI/2;o.push(fn(cx+Math.cos(t)*r,cy+Math.sin(t)*r))}return poly(o)};
  const an=lerp(Math.PI,1.32,L.open),ld=(r,h)=>q(D+Math.cos(an)*h*1,3+Math.sin(an)*h+(1-L.open)*2,r);
  return {base:rr((r,f)=>q(f,3,r),-HW,HW,0,D,6),foot:L.deck>.01?rr((r,f)=>q(f,3-3*L.deck,r),-HW,HW,0,D,6):null,keys:[0,1,2].map(i=>rr((r,f)=>q(f,3.2,r),-HW+7,HW-7,10+i*12,19+i*12,2)),lid:rr(ld,-HW,HW,0,68,8),dot:(()=>{const o=[];for(let i=0;i<24;i++){const a=i/24*TAU;o.push(ld(Math.cos(a)*7.5,37+Math.sin(a)*7.5))}return poly(o)})(),ground:[[-HW,2],[HW,2],[HW,D],[-HW,D]].map(([r,f])=>{const F=F0+f,x=F*c-r*n,z=F*n+r*c;return [x+3,z+3,5]})}}

/* 头像用的桌面：同一台电脑，mid 画在键盘和屏幕之间；at(前,高,右) 给出爪子落点 */
function desk(g,T,L,mid){const C=Math.cos(CAM),N=Math.sin(CAM),c=Math.cos(L.yaw),n=Math.sin(L.yaw),pr=q=>[q[0],-q[1]*C+q[2]*N],at=(f,u,r)=>pr([f*c-r*n,u,f*n+r*c]);
  if(!L.k){mid?.(at);return}
  if(Flow.plane(g,L,g.getTransform(),()=>mid?.(at)))return
  const lap=laptop({pr,dy:0,o:{yaw:L.yaw}},T,L),rim=d=>{g.strokeStyle=T.edge;g.lineWidth=5.3;g.stroke(d)};
  g.save();g.lineJoin="round";rim(lap.base);if(L.open>.2)rim(lap.lid);g.fillStyle=T.lapD;g.fill(lap.base);g.fillStyle="#8E98AA";lap.keys.forEach(k=>g.fill(k));
  if(L.open>.2)mid?.(at);g.fillStyle=T.lap;g.fill(lap.lid);g.fillStyle=T.tint;g.fill(lap.dot);if(L.open<=.2)mid?.(at);g.restore()}
/* 浮着的圆爪：pad 1 时肉垫朝外；arm 大于 0 时爪尖朝上，下面带一截胳膊 */
function mitt(g,T,x,y,k,rot=0,pad=0,arm=0){if(k<.02)return;return Flow.item(g,'palm',x,y,()=>mittArt(g,T,x,y,k,rot,pad,arm),false,true)}
function mittArt(g,T,x,y,k,rot=0,pad=0,arm=0){if(k<.02)return;const R=18;g.save();g.translate(x,y);g.rotate(rot);g.scale(k,k);
  if(pelt)T={...T,edge:T.edge==='transparent'?pelt.rim||'transparent':T.edge,cov:pelt.toe,eye:pelt.pad};
  for(const e of (frameDark?[0]:[2.65,0])){g.fillStyle=e?T.edge:pelt?arm?pelt.body.left[0]:pelt.body.mitt:coat(g,T,0,R*.5,0,R*2.1,.5);g.beginPath();if(arm)g.roundRect(-R-e,-R-e,2*(R+e),2*(R+e)+arm,R+e);else g.ellipse(0,0,R+e,R*.93+e,0,0,TAU);g.fill()}
  if(pelt&&arm){g.fillStyle=pelt.body.mitt;g.beginPath();g.ellipse(0,0,R,R,0,0,TAU);g.fill()}
  if(arm)g.scale(1,-1);if(pad){g.fillStyle=T.eye;g.beginPath();g.ellipse(0,4,6.6,5.2,0,0,TAU);g.fill();for(const q of[-7,0,7]){g.beginPath();g.arc(q,-4.6-(q?0:2.2),2.6,0,TAU);g.fill()}}
  else{g.strokeStyle=T.cov;g.lineWidth=2.4;g.lineCap="round";for(const q of[-5.4,5.4]){g.beginPath();g.moveTo(q,R*.36);g.lineTo(q*1.08,R*.74);g.stroke()}}
  g.restore()}

function bones(g,s){g.save();const c=q=>s.pr(q);g.lineWidth=2;g.strokeStyle="#FFB020";g.fillStyle="#FFB020";
  const ln=(a,b,w=3)=>{const x=c(a),y=c(b);g.beginPath();g.moveTo(...x);g.lineTo(...y);g.stroke();for(const q of[x,y]){g.beginPath();g.arc(q[0],q[1],w,0,TAU);g.fill()}};
  s.parts.body.forEach(h=>ln(h[0],h[1]));s.parts.tail.forEach(h=>ln(h[0],h[1],2.2));Object.values(s.parts.legs).forEach(l=>l.h.forEach(h=>ln(h[0],h[1])));
  const n=s.parts.body.at(-1)[1];ln(n,s.hc);for(const e of[-1,1])ln(s.hc,s.hpnt(e*47,80,-2));g.restore()}

return {earRoots,desk,mitt,toes:mittArt,plane:laptop,drawEyes:face,coat,tailRest,eyeFlip,EYES,eyeMix,eyeOf,THEME,STAND,POSE,KEYS,CAM,mix,draw,dress,solve,lerp,clamp,ss,TAU};
})();
/* doko 的动作和行为 */
const Acts=(()=>{
const {POSE,mix,lerp,clamp,ss,TAU}=Rig,PI=Math.PI,sin=Math.sin,cos=Math.cos;
const seg=(t,a,b)=>clamp((t-a)/(b-a),0,1);
const add=(p,o)=>{const q={...p};for(const k in o)q[k]=(q[k]||0)+o[k];return q};
const set=(p,o)=>({...p,...o});
// 关键帧：[[时刻, 姿势, 缓动]]
const keys=(t,ks)=>{for(let i=ks.length-1;i>=0;i--)if(t>=ks[i][0]){if(i===ks.length-1)return ks[i][1];const n=ks[i+1];return mix(ks[i][1],n[1],(n[2]||ss)(seg(t,ks[i][0],n[0])))}return ks[0][1]};
const out=t=>1-(1-t)**3,inn=t=>t*t*t,back=t=>{const c=1.9;return 1+(c+1)*(t-1)**3+c*(t-1)**2};
const breathe=(p,t,a=1,sp=1)=>{const s=sin(t*2.1*sp)*a;return add(p,{hr:s*.7,cr:s*1.1,cu:s*.5,ku:s*1.3})};
const foot=(ph,o,d,A,h)=>{const t=((ph+o)%1+1)%1;if(t<d)return [A*(1-2*t/d),0];const q=(t-d)/(1-d);return [-A+2*A*ss(q),h*sin(PI*q)]};
function gait(ph,run,amt=1,st=1){
  const S=POSE.stand,mk=(O,d,A,h)=>{const o={};["bl","fl","br","fr"].forEach((n,i)=>{const [f,u]=foot(ph,O[i],d,A,h);o[n+"f"]=f*amt;o[n+"u"]=u*amt});return o};
  const a=ph*TAU;
  const w=add(add(S,mk([0,.25,.5,.75],.58,25*st,16)),{hu:2.4*sin(a*2)*amt,cu:-2.4*sin(a*2+.6)*amt,ku:2.2*sin(a*2-.4)*amt,kf:1.6*cos(a*2)*amt,hl:.045*sin(a)*amt,tp:0});
  if(run<=0)return w;
  // 奔跑：身体拉到最长，再收成一团，每圈一次
  const e=cos(a),n=sin(a),fr=o=>[30+48*st*cos(a-.12-o),12+20*Math.max(0,-sin(a-.12-o))],bk=o=>[-40-50*st*cos(a+.12-o),12+18*Math.max(0,sin(a+.12-o))];
  const [f1,u1]=fr(0),[f2,u2]=fr(.4),[b1,v1]=bk(0),[b2,v2]=bk(.4);
  const r=set(S,{hf:-44-15*e,cf:28+13*e,kf:58+13*e,hu:55-3*e+4*n,cu:54+3*e-5*n,ku:94+2*e-4*n,arch:4-9*e,hr:32-2*e,cr:30-1.5*e,lift:5+7*e,tp:2.8,tc:.012,tb:0,tk:-.75,ear:.18,pup:.85,
    flf:f1,flu:u1,frf:f2,fru:u2,blf:b1,blu:v1,brf:b2,bru:v2,hp:.04*n});
  return mix(w,r,run)}
const mirror=p=>set(p,{hy:-p.hy,earL:p.earR,earR:p.earL,k:-p.k,ty:-p.ty,tw:-p.tw,hl:-p.hl,flf:p.frf,frf:p.flf,flu:p.fru,fru:p.flu,flr:-p.frr,frr:-p.flr,blf:p.brf,brf:p.blf,blr:-p.brr,brr:-p.blr});

const swat=n=>t=>{const s=n==="fl"?-1:1,S=POSE.stand;
  const up=set(add(S,{cu:12,cf:-9,hf:3,ku:11,kf:-17,hl:-.09*s,hu:-7,arch:3}),{[n+"f"]:s>0?92:98,[n+"u"]:s>0?84:96,[n+"r"]:s>0?50:-34,pad:1,pup:1,tp:2.1});
  const hit=set(add(S,{cu:-15,cf:9,ku:-24,kf:12,hl:.08*s,hu:5,hp:-.1}),{[n+"f"]:74,[n+"u"]:11,[n+"r"]:8*s,pup:1,tp:2.0});
  return {p:keys(t,[[0,S],[.065,up,out],[.085,up],[.13,hit,inn],[.21,hit],[.42,S]]),hit:.13,paw:n}};

/* 每个动作：t 秒 → 姿势；d 时长；loop 循环 */
const A={
 walk:{loop:.72,f:t=>({p:gait(t/.72,0)})},
 run:{loop:.44,f:t=>({p:gait(t/.44,1)})},
 sit:{loop:4,f:t=>{const b=t%4;return {p:breathe(set(POSE.sit,{earL:b>1.5&&b<1.68?.35:0}),t)}}},
 lick:{d:3.2,f:t=>{const k=ss(seg(t,0,.35))*(1-ss(seg(t,2.8,3.2))),l=sin(t*13);return {p:mix(POSE.sit,set(POSE.sit,{frf:58,fru:84+l*4,frr:6,hp:.02+l*.07,hl:.16,ku:116+l*2,mouth:.4+.4*l,pad:0}),k),eye:k>.3?"lick":""}}},
 loaf:{loop:4,f:t=>({p:breathe(set(POSE.loaf,{open:.62+.12*sin(t*.9)}),t,1.2)})},
 lie:{d:2.1,f:t=>({p:keys(t,[[0,POSE.stand],[.45,POSE.sit],[.8,POSE.sit],[1.25,POSE.loaf],[1.5,set(POSE.loaf,{open:.3})],[2.1,POSE.sleep]])})},
 sleep:{loop:3.6,f:t=>{const s=sin(t*1.745);return {p:add(POSE.sleep,{hr:s*1.6,cr:s*1.4,ku:s*1.5,hu:s*.8}),zz:1}}},
 wake:{d:2.6,f:t=>({p:keys(t,[[0,POSE.sleep],[.35,set(POSE.loaf,{open:.35,k:.008})],[.7,set(POSE.loaf,{open:.8,k:0})],[1.05,POSE.stretch],[1.65,add(POSE.stretch,{flf:5,frf:5,hu:3,tc:.05})],[2.05,POSE.stand],[2.2,set(POSE.stand,{hl:.2,open:0})],[2.32,set(POSE.stand,{hl:-.2,open:0})],[2.44,set(POSE.stand,{hl:.1})],[2.6,POSE.stand]])})},
 pawL:{d:.42,f:swat("fl")},
 pawR:{d:.42,f:swat("fr")},
 paws:{d:.52,f:t=>{const S=POSE.stand,hit=set(add(S,{cu:-19,cf:11,ku:-29,kf:14,hu:7,hp:-.12}),{flf:76,frf:76,flu:11,fru:11,flr:-15,frr:15,pup:1,tp:2.0});
   return {p:keys(t,[[0,S],[.05,add(POSE.crouch,{hu:-2})],[.13,POSE.rear,out],[.16,POSE.rear],[.21,hit,inn],[.31,hit],[.52,S]]),hit:.21,paw:"both",big:1}}},
 pounce:{d:1.15,f:t=>{const w=seg(t,.08,.5),wig=sin(t*30)*(t<.5?1:0);const C=add(POSE.crouch,{hl:0});
   const p=keys(t,[[0,POSE.stand],[.14,C,out],[.5,C],[.6,set(POSE.pounce,{lift:14}),out],[.74,set(POSE.pounce,{lift:34,blf:-74,brf:-74,blu:22,bru:22}),out],[.88,add(POSE.crouch,{flf:18,frf:18}),inn],[.95,add(POSE.crouch,{flf:18,frf:18,sq:.06})],[1.15,POSE.stand]]);
   return {p:add(p,{blr:wig*2*w,brr:wig*2*w,tw:0}),yaw:wig*.035*w,hit:.88,paw:"both",go:ss(seg(t,.5,.88))}}},
 stretch:{d:2.4,f:t=>{const S=add(POSE.stretch,{});return {p:keys(t,[[0,POSE.stand],[.55,S],[1.2,add(S,{flf:6,frf:6,hu:4,cu:-3,tc:.06,hp:.1})],[1.7,S],[2.4,POSE.stand]])}}},
 meow:{d:1.1,f:t=>{const k=back(seg(t,0,.16))*(1-ss(seg(t,.8,1.05)));return {p:add(mix(POSE.stand,add(POSE.stand,{ku:7,kf:3,hp:.3,cu:4,mouth:1.1,ear:.16}),k),{mouth:sin(t*26)*.12*k,ku:sin(t*26)*.6*k}),eye:"smile"}}},
 purr:{d:2.8,f:t=>{const k=ss(seg(t,0,.3))*(1-ss(seg(t,2.5,2.8))),v=sin(t*62)*k;return {p:add(gait(t/.6,0,.55*ss(seg(t,.25,.5))*(1-ss(seg(t,2.1,2.4)))),{hl:.13*sin(t*3.4)*k,hr:v*.7,cr:v*.7,ku:v*.6,tp:-.18*k}),yaw:TAU*ss(seg(t,.3,2.35)),eye:t>1.75&&t<2.62?"laugh":"smile"}}},

 /* ── doko 自己的八个表情：眼睛起头，全身跟上 ── */
 // 好奇：歪头，一只耳朵转过去，再换一边
 curious:{d:2.9,f:t=>{const k=ss(seg(t,0,.32))*(1-ss(seg(t,2.45,2.9))),w=lerp(1,-.8,ss(seg(t,1.25,1.6))),S=set(POSE.stand,{hl:.36*w,kf:59,ku:112,cf:31,earL:w>0?0:.5*-w,earR:w>0?.5*w:0,tp:2.0,flf:38});return {p:breathe(mix(POSE.stand,S,k),t),eye:t>.05&&t<2.5?"curious":""}}},
 // 疑惑：坐下，尾巴弯成问号
confuse:{d:3.4,f:t=>{const k=ss(seg(t,0,.4))*(1-ss(seg(t,3,3.4))),S=set(POSE.sit,{hl:-.27,hp:.05,kf:32,hy:.12,earL:.42,tq:1,ty:0,tw:0,tl:1.3,tr:.72});return {p:breathe(mix(POSE.sit,S,k),t),eye:t>.1&&t<3?"confuse":""}}},
 // 兴奋：压低前身，屁股轻晃，跳一下
 excite:{d:2.5,f:t=>{const C=set(POSE.crouch,{hu:60,cu:35,ku:76,kf:58,flf:60,frf:60,flr:-27,frr:27,blf:-46,brf:-46,tp:2.0,tb:.3,tk:-.5,ear:0}),w=ss(seg(t,.2,.45))*(1-ss(seg(t,1.35,1.5))),wig=sin(t*15)*w,j=seg(t,1.62,2.02);
   const p=keys(t,[[0,POSE.stand],[.24,C,out],[1.45,C],[1.6,add(C,{hu:-10,sq:.05})],[1.72,set(POSE.stand,{flf:44,frf:44,flu:20,fru:20,pup:1}),out],[2.02,POSE.stand],[2.1,add(POSE.stand,{sq:.07,cu:-4,hu:-4})],[2.5,POSE.stand]]);
   return {p:add(p,{hl:-.05*wig,lift:sin(PI*j)*30}),yaw:.07*wig,eye:t>.06&&t<2.3?"excite":""}}},
 // 害羞：扭开头，抬爪挡住半边脸，再偷看一眼
 shy:{d:3.4,f:t=>{const k=ss(seg(t,.05,.45))*(1-ss(seg(t,2.9,3.35))),pk=ss(seg(t,1.35,1.65))*(1-ss(seg(t,2.25,2.5))),S=set(POSE.sit,{hl:lerp(.17,.06,pk),hp:lerp(-.05,.05,pk),hy:lerp(.14,0,pk),kf:26,ku:116,ear:.24,cover:1,frf:lerp(88,86,pk),fru:lerp(121,88,pk),frr:lerp(38,40,pk)});
   return {p:breathe(mix(POSE.sit,S,k),t,.7),eye:t>.08&&t<2.95?"shy":""}}},
 // 吃惊：原地弹起，弓背，落地还愣着
 startle:{d:1.9,f:t=>{const j=seg(t,.07,.47),U=set(POSE.stand,{arch:20,hf:-32,cf:22,hu:70,cu:70,kf:38,ku:124,flf:34,frf:34,blf:-34,brf:-34,flr:-24,frr:24,blr:-26,brr:26,ear:.42,tp:1.62,tb:0,tk:0,tc:0}),G=set(U,{hu:58,cu:56,ku:108,arch:12});
   return {p:add(keys(t,[[0,POSE.stand],[.07,add(POSE.crouch,{ku:14})],[.2,U,out],[.47,U],[.54,add(G,{sq:.07})],[.66,G],[1.3,G],[1.9,POSE.stand]]),{lift:sin(PI*j)*40}),eye:t<1.35?"startle":"alert"}}},
 // 专注干活：坐在电脑后面敲键盘，边想边做
 work:{loop:8,f:t=>{const b=t%8,ty=(o)=>{const q=(t*3.6+o)%1;return 6*Math.max(0,sin(q*TAU))},rest=ss(seg(b,3.1,3.3))*(1-ss(seg(b,4.3,4.5))),th=ss(seg(b,3.1,3.5))*(1-ss(seg(b,4.3,4.7))),k=ss(seg(t,0,.35)),l=1-rest;
   const S=set(POSE.sit,{cf:17,cu:62,kf:27,ku:111,hp:-.08+.12*th,hl:.02*sin(t*1.3)+.2*th,flf:60,frf:60,flr:-19,frr:19,flu:14+ty(0)*l,fru:14+ty(.5)*l,earL:.3*th});
   return {p:breathe(mix(POSE.sit,S,k),t,.8),lap:{k:clamp(back(seg(t,0,.34)),0,1.1),open:ss(seg(t,.26,.62))},eye:t<.3?"":th>.4?"curious":b>6.3&&b<7.5?"smile":"focus"}}},
 // 完成：合上电脑，小跳一下
 done:{d:2,f:t=>{const j=seg(t,.72,1.14);return {p:add(keys(t,[[0,set(POSE.sit,{flf:60,frf:60})],[.16,set(POSE.sit,{flf:84,frf:84,flu:46,fru:46,ku:112})],[.36,set(POSE.sit,{flf:66,frf:66,flu:24,fru:24,ku:108}),inn],[.5,POSE.sit],[.72,add(POSE.crouch,{ku:12})],[.86,add(POSE.stand,{flf:16,frf:16,flu:26,fru:26,ku:6,hp:.16}),out],[1.14,POSE.stand],[1.22,add(POSE.stand,{sq:.08,ku:-6})],[1.42,POSE.stand],[2,POSE.stand]]),{lift:sin(PI*j)*42}),lap:{k:1-ss(seg(t,.42,.62)),open:1-ss(seg(t,.12,.38))},eye:t>.38&&t<1.75?"laugh":"smile"}}},
 yay:{d:1.35,f:t=>{const j=seg(t,.16,.58);return {p:add(keys(t,[[0,POSE.sit],[.16,add(POSE.crouch,{ku:12})],[.3,add(POSE.stand,{flf:16,frf:16,flu:26,fru:26,ku:6,hp:.16}),out],[.58,POSE.stand],[.66,add(POSE.stand,{sq:.08,ku:-6})],[.86,POSE.stand],[1.35,POSE.stand]]),{lift:sin(PI*j)*42}),eye:"laugh"}}},
 // 等你确认：坐直，睁大眼看你，伸爪轻拍两下光标
 ask:{loop:3.4,f:t=>{const b=t%3.4,k=ss(seg(b,.35,.62))*(1-ss(seg(b,1.7,2))),d=q=>ss(seg(b,q,q+.11))*(1-ss(seg(b,q+.17,q+.34))),h=Math.max(d(.72),d(1.16)),tilt=ss(seg(b,1.9,2.2))*(1-ss(seg(b,3,3.3))),S=set(POSE.sit,{ku:121,cu:69,hp:.06});
   return {p:breathe(mix(S,set(S,{frf:76,fru:lerp(52,15,h),frr:6,cf:16,kf:29,hl:-.07}),k),t,.8),k:0,eye:"ask",touch:k,tilt,tap:Math.floor(t/3.4)*2+(b>.83)+(b>1.27),paw:"fr",hl:tilt*.16}}},
 // 钻洞：缩一下，跳起，头朝下扎进去，尾巴最后消失
 dive:{d:.8,f:t=>{const u=seg(t,.1,.27),q=seg(t,.27,.54),J=set(POSE.pounce,{flf:46,frf:46,flu:16,fru:16,blf:-62,brf:-62,blu:30,bru:30,tp:2.7,tc:.03,tb:.1,tk:-.2});
   return {p:set(keys(t,[[0,POSE.stand],[.1,add(POSE.crouch,{sq:.05}),out],[.25,J,out],[.8,J]]),{lift:62*out(u)-390*inn(q)*.35-390*q*.65*q}),pitch:-.75*ss(u)-.75*ss(q),eye:"startle"}}},
 // 钻出来：先冒头，再整只蹦上来，落地一蹲
 pop:{d:.78,f:t=>{const r=out(seg(t,0,.32)),q=seg(t,.32,.5),U=set(POSE.stand,{flf:40,frf:40,flu:40,fru:40,flr:-26,frr:26,ku:122,hp:.14,blu:4,bru:4,tp:3.6,tb:0,tk:0,ear:.1});
   return {p:set(keys(t,[[0,U],[.34,U],[.5,add(POSE.stand,{sq:.02})],[.57,add(POSE.stand,{sq:.1,ku:-8,cu:-5,hu:-5}),out],[.78,POSE.stand]]),{lift:lerp(-250,48,r)*(1-inn(q))}),eye:t<.2?"startle":t<.7?"laugh":"smile"}}},
 // 接活：竖起耳朵，点一下头
 hear:{d:1.15,f:t=>{const k=ss(seg(t,0,.2))*(1-ss(seg(t,.95,1.15))),n=ss(seg(t,.42,.58))*(1-ss(seg(t,.62,.82)));return {p:mix(POSE.stand,set(POSE.stand,{ku:120-9*n,hp:.08-.3*n,ear:-.12,cu:66}),k),eye:t<.4?"ask":"smile"}}}
};
/* 每个表情从哪个角度看最清楚 */
const FACE={dive:.5,pop:1.02,confuse:.32,excite:.62,startle:.6,shy:1.2,ask:.62,work:1,done:.95,yay:.95};
/* 左右不对称的表情，朝左时整个镜像 */
const SIDED=new Set(["curious","confuse","shy","ask","work"]);
return {A,FACE,SIDED,gait,mirror,add,set,keys,seg}})();

/* 行为。规则见 ../doko-动态规范.md：短绳牵引、眼先头后身、脚踩实、按距离迈步、带速度衔接 */
const LEGS=["fl","fr","bl","br"],PAIR={fl:"fr",fr:"fl",bl:"br",br:"bl"},PAW={pawL:["fl"],pawR:["fr"],paws:["fl","fr"]};
class Cat{
  constructor(){Object.assign(this,{x:0,z:0,ax:0,az:0,yaw:Math.PI-.95,w:0,vx:0,vz:0,sp:0,fwd:0,state:"free",t:0,ph:0,go:"idle",slow:0,quick:0,idle:0,seat:"stand",shown:null,vel:null,off:null,look:0,lookP:0,ex:0,ey:0,att:0,time:0,blink:2,ev:[],bend:0,sleepDir:1,opt:{},paw:null,q:[],ft:{},hop:9,slip:0,carriage:new Carriage(),V:{x:0,z:0},ln:{vx:0,vz:0,fx:0,fz:0,gx:0,gz:0}})}
  static STAY=new Set(["purr","lie","sleep","wake","meow","stretch","lick","pounce","curious","confuse","excite","shy","startle","work","done","yay","ask","hear","dive","pop"]);
  static LOCK=new Set(["free","meow","curious","hear"]);
  /* 演表情时头还跟多少光点 */
  static AIM={work:.1,shy:0,confuse:0,curious:.4,excite:.6,startle:.5,done:.2,yay:.2,ask:.3,hear:.4,dive:0,pop:.2};
  static BLEND={sit:.34,lie:.2,sleep:.12,wake:.14,purr:.16,confuse:.3,shy:.24,startle:.07,work:.3,ask:.28,done:.16,yay:.16,dive:.09,pop:.02};
  get busy(){return this.state!=="free"}
  get asleep(){return this.state==="lie"||this.state==="sleep"}
  ease(d){this.off={d,fresh:1}}
  free(d=.16){this.state="free";this.opt={};this.seat="stand";this.go="idle";this.idle=0;this.ease(d)}
  play(n,opt={}){if(PAW[n])return this.strike(n);this.state=n;this.t=0;this.opt=opt;this.idle=0;this.hitDone=0;this.pivot=null;this.dash=null;this.paw=null;this.q=[];this.seat="stand";this.go="idle";this.ease(Cat.BLEND[n]||.15);if(n==="lie"||n==="sleep")this.sleepDir=Math.cos(this.yaw)>=0?1:-1}
  /* 拍：叠加在当前动作上，跑着也能拍；连点排队 */
  strike(n){if(["work","done","yay","ask","startle","hear","dive","pop"].includes(this.state))return;if(this.busy){if(this.asleep)this.hop=0;this.free(.13)}if(this.seat!=="stand"){this.seat="stand";this.ease(.13)}this.idle=0;this.pivot=null;
    if(this.dash||this.paw){if(this.q.length<3)this.q.push(n)}else this.paw={n,t:0}}
  warpTo(x,z,yaw){this.init=1;Object.assign(this,{x,z,yaw,w:0,vx:0,vz:0,sp:0,fwd:0,ft:{},lt:null,mk:null,shown:null,vel:null,off:null,carriage:new Carriage(),dash:null,pivot:null,paw:null,q:[],lap:null,hop:9,V:{x:0,z:0},ln:{vx:0,vz:0,fx:0,fz:0,gx:0,gz:0}});this.ax=x+76*Math.cos(yaw);this.az=z+76*Math.sin(yaw)}
  leap(ex){this.dash={v:0,max:Rig.clamp(ex/.27,900,9000)}}

  /* 一小步身体移动 */
  move(h,T,R,slack){
    const {lerp,clamp,ss,TAU}=Rig,wrap=a=>((a+Math.PI)%TAU+TAU)%TAU-Math.PI,V=this.V;
    let dx=T.x-this.x,dz=T.z-this.z,y=Math.hypot(dx,dz)||1e-6;const vs=Math.hypot(V.x,V.z*.6);
    // 朝向：看向光点略微靠前的地方；小偏差只动头
    let e;
    if(this.pivot!=null)e=wrap(this.pivot-this.yaw);
    else{const k=lerp(.03,.09,ss((vs-300)/900));let lx=V.x*k,lz=V.z*k;const l=Math.hypot(lx,lz),m=1.3*R;if(l>m){lx*=m/l;lz*=m/l}
      const gx=dx+lx,gz=dz+lz;e=Math.hypot(gx,gz)>.42*R?wrap(Math.atan2(gz,gx)-this.yaw):0;
      if(vs>160||y>R*1.12||Math.abs(e)>.42)this.turning=1;else if(Math.abs(e)<.05)this.turning=0;if(!this.turning)e=0}
    if(Math.abs(e)>2.2){this.side||=Math.sin(this.yaw+e/2)>=-.12?Math.sign(e):-Math.sign(e);if(Math.sign(e)!==this.side)e+=this.side*TAU}else if(Math.abs(e)<1)this.side=0;
    const W=this.pivot!=null?9:19,top=this.pivot!=null?4.2:15;this.w=clamp(this.w+(W*W*e-2*W*this.w)*h,-top,top);
    const c0=Math.cos(this.yaw),s0=Math.sin(this.yaw);this.yaw+=this.w*h;const c=Math.cos(this.yaw),s=Math.sin(this.yaw);
    if(this.pivot!=null){const ox=T.x-R*c-this.x,oz=T.z-R*s-this.z,l=Math.hypot(ox,oz)||1e-6,k=Math.min(1,620*h/l);this.x+=ox*k;this.z+=oz*k;return}
    // 短绳：够不着才被牵着走，落后有上限；跳远用冲刺
    if(y>R){let ex=y-R,m;if(this.dash){const D=this.dash;D.max=Math.max(D.max,ex/.4);D.v=Math.min(D.v+D.max/.075*h,D.max,ex/.055+50);m=Math.min(ex,D.v*h);this.eta=ex/Math.max(D.v,1);if(ex-m<4)this.dash=null}
      else m=ex-Math.min(ex*Math.exp(-h/.036),58);this.x+=dx/y*m;this.z+=dz/y*m}else this.dash=null;
    // 够得着：身体慢慢挪到舒服的位置
    if(!this.dash){dx=T.x-this.x;dz=T.z-this.z;y=Math.hypot(dx,dz)||1e-6;const ox=T.x-R*c-this.x,oz=T.z-R*s-this.z,l=Math.hypot(ox,oz),f=ss(((dx*c+dz*s)/y+.1)/.75)*(1-.8*ss((vs-500)/900)),k=l>slack?Math.min((l-slack*.6)*(1-Math.exp(-h/.075)),360*h)*f/l:0;this.x+=ox*k;this.z+=oz*k}
  }

  update(dt,tg,o={}){
    const {lerp,clamp,ss,mix,KEYS,TAU}=Rig,A=Acts.A,R=o.reach??76,px=1/(o.scale||1),sa=o.sa||1,ez=k=>1-Math.exp(-dt*k),wrap=a=>((a+Math.PI)%TAU+TAU)%TAU-Math.PI;
    this.time+=dt;this.t+=dt;this.blink-=dt;this.hop+=dt;if(this.blink<-.13)this.blink=1.6+Math.random()*3.6;
    if(!this.init){this.init=1;this.x=this.ax-R*Math.cos(this.yaw);this.z=this.az-R*Math.sin(this.yaw)}
    const V=this.V,stay=Cat.STAY.has(this.state),x0=this.x,z0=this.z,T=tg||{x:this.x+R*Math.cos(this.yaw),z:this.z+R*Math.sin(this.yaw)},L=tg&&this.lt||T;
    // 光点速度；一帧跳很远算“跳远”
    const jx=T.x-L.x,jz=T.z-L.z,jump=Math.hypot(jx,jz*sa)/px;
    if(jump>150&&!stay){this.leap(Math.hypot(T.x-this.x,T.z-this.z)-R);V.x=V.z=0}else{const k=ez(28);V.x+=(jx/dt-V.x)*k;V.z+=(jz/dt-V.z)*k}
    this.lt=tg?{x:T.x,z:T.z}:null;this.mk??={x:T.x,z:T.z};
    const vp=Math.hypot(V.x,V.z*sa)/px,off=Math.hypot(T.x-this.mk.x,(T.z-this.mk.z)*sa)/px,ev=o.eye||T;
    this.att+=((vp>12?1:0)-this.att)*ez(vp>12?16:1.3);
    // 睡着：轻碰慢慢醒，快甩立刻弹起来
    if(this.asleep&&off>5){if(vp>420||off>40){this.hop=0;this.free(.2)}else{this.play("wake")}this.mk={x:T.x,z:T.z}}
    else if(this.state==="wake"&&off>40){this.hop=0;this.free(.18);this.mk={x:T.x,z:T.z}}
    const st2=Cat.STAY.has(this.state);if(st2)this.held=1;
    if(tg&&!st2){const slack=this.seat==="stand"?11:30,far=Math.hypot(T.x-this.x,T.z-this.z)-R;
      // 刚演完动作、光点已经走远：跑过去，不能一帧拉过去
      if(this.held&&far*px>40&&!this.dash)this.leap(far);this.held=0;
      if(this.seat!=="stand"&&(far>12||Math.hypot(T.x-this.ax,T.z-this.az)>slack)){this.seat="stand";this.idle=0;this.ease(.17)}
      if(this.pivot!=null&&off>6)this.pivot=null;if(far*px>260&&!this.dash&&vp<60)this.leap(far);
      const N=Math.max(1,Math.ceil(dt/.005));for(let i=1;i<=N;i++)this.move(dt/N,{x:lerp(L.x,T.x,i/N),z:lerp(L.z,T.z,i/N)},R,slack)}
    else{this.w=0;this.dash=null}
    // 演动作时原地转向：绕着光点转
    if(this.state==="dive"||this.state==="pop")this.yaw+=wrap((this.opt.face??this.yaw)-this.yaw)*ez(16);
    else if(st2){const cx=this.x+R*Math.cos(this.yaw),cz=this.z+R*Math.sin(this.yaw);
      if(this.opt.face!=null)this.yaw+=wrap(this.opt.face-this.yaw)*ez(12);
      if(this.asleep&&(this.t>1.35||this.state==="sleep"))this.yaw+=wrap((this.sleepDir>0?.12:Math.PI-.12)-this.yaw)*ez(2.6);
      this.x=cx-R*Math.cos(this.yaw);this.z=cz-R*Math.sin(this.yaw)}
    const c=Math.cos(this.yaw),s=Math.sin(this.yaw);this.ax=this.x+R*c;this.az=this.z+R*s;this.gap=Math.hypot(T.x-this.ax,(T.z-this.az)*sa)/px;
    this.vx=st2?0:(this.x-x0)/dt;this.vz=st2?0:(this.z-z0)/dt;const v=Math.hypot(this.vx,this.vz*.62);this.sp+=(v-this.sp)*ez(22);this.fwd+=((this.vx*c+this.vz*s)-this.fwd)*ez(22);

    // 停下后的节奏：0.5 秒转向你，1 秒坐下，再过 2.2 秒躺下
    if(off>7&&this.seat==="stand"||this.paw||this.dash||this.busy){this.idle=0;if(!this.asleep&&this.state!=="wake")this.mk={x:T.x,z:T.z}}else this.idle+=dt;
    if(this.seat!=="stand"&&off>7){this.idle=Math.min(this.idle,1.2);this.mk={x:T.x,z:T.z}}
    if(!this.busy&&!o.stay&&!this.paw){const q=this.idle;
      if(this.seat==="stand"){if(q>.5&&this.pivot==null&&this.sp<60){const g=Math.cos(this.yaw)>=0?1.02:Math.PI-1.02;if(Math.abs(wrap(g-this.yaw))>.3){this.pivot=g;this.mk={x:T.x,z:T.z}}}
        if(this.pivot!=null&&Math.abs(wrap(this.pivot-this.yaw))<.035)this.pivot=null;
        if(q>1&&this.pivot==null&&this.sp<25&&this.att<.3){this.seat="sit";this.ease(.34)}}
      else if(this.seat==="sit"&&q>9){this.seat="loaf";this.ease(.5)}else if(q>14){this.play("lie");this.t=1.25}}

    // 底层姿势
    let res;const mv=this.sp;
    if(this.busy){const a=A[this.state];res=a.f(this.state==="sleep"?0:a.loop?this.t:Math.min(this.t,a.d));
      if(res.hit&&this.t>=res.hit&&!this.hitDone){this.hitDone=1;this.ev.push(["hit",res.paw,res.big])}
      if(res.tap>(this.tapN||0))this.ev.push(["hit",Math.cos(this.opt.face??this.yaw)<0?"fl":"fr"]);this.tapN=res.tap||0;
      if(this.state==="lie"&&this.t>=a.d){this.state="sleep";this.t=0}
      else if(!a.loop&&this.t>=a.d||this.opt.for&&this.t>=this.opt.for){const q=this.opt,was=this.state;this.free(.16);this.mk={x:T.x,z:T.z};this.ev.push(["end",was]);if(q.then)this.play(q.then,q.thenOpt||{face:q.face})}
    }else if(this.seat!=="stand"){// Hold still while stopped so the frame can settle; seated, only an ear twitches now and then.
      const b=this.time%4;res=A[this.seat].f(0);if(this.seat==="sit"&&b>1.5&&b<1.68)res.p.earL=.35;
      // 坐着等的时候偶尔歪头看你、眨一只眼
      const q=this.idle,k=this.seat==="sit"?ss((q-3.4)/.35)*(1-ss((q-5)/.4)):0;res.hl=.2*k;if(k>.3)res.eye="curious";else if(this.seat==="sit"&&q>7&&q<7.7)res.eye="wink"}
    else{// 走跑两道门槛；进入时从最接近当前脚位的一拍开始
      const was=this.go;this.slow=mv<24?this.slow+dt:0;
      if(this.go==="run"){if(mv<300)this.go=mv<50?"idle":"walk"}
      else if(mv>430&&(this.quick+=dt)>.05)this.go="run";
      else if(this.go==="walk"){if(this.slow>.05)this.go="idle"}else if(mv>52&&this.pivot==null)this.go="walk";
      if(mv<430)this.quick=0;
      if(this.go!==was){if(this.go!=="idle")this.ph=this.match(this.go==="run"?1:0);this.ease(this.go==="idle"?.18:.12)}
      if(this.go==="idle"){res={p:Rig.STAND};this.slip=0}else res={p:{...Rig.STAND,...this.carriage.stride(this,dt,mv)}}}
    let p={...res.p};
    const mir=this.busy&&Acts.SIDED.has(this.state)&&(this.opt.face!=null?Math.cos(this.opt.face)<0:Math.cos(this.yaw)<0);let look0=res.eye;
    if(mir){p=Acts.mirror(p);look0=Rig.eyeFlip(Rig.eyeOf(res.eye,p))}
    else if(this.asleep&&this.sleepDir<0&&Math.abs(p.k)>.0005)p=Acts.mirror(p);
    // 朝左坐、趴时尾巴也换边，始终绕在身后看得见的一侧
    else if(this.seat!=="stand"||["lick","done","yay","lie","wake"].includes(this.state)){
      // Commit to the landing side at the start of the blend. Flipping an
      // already curled tail halfway through a turn snaps it across the head.
      const side=this.asleep?this.sleepDir:this.opt.tailSide??Math.cos(this.yaw);
      if(side<0){p.ty=-p.ty;p.tw=-p.tw}
    }

    // A curled tail takes its target pose, since Carriage already eases it; the tip sways while grooming.
    const q=this.time,sway=this.state==="lick"?u=>[.14*Math.sin(1.13*q-1.9*u)*u**1.8,.11*Math.sin(.83*q+1-1.9*u)*u**1.8]:null;
    const around=this.busy||this.seat!=="stand"?Rig.tailRest(p,sway):null;

    if(res.hl)p.hl+=mir?-res.hl:res.hl;
    // 伸爪碰光点
    if(res.touch){const dx=ev.x-this.x,dz=ev.z-this.z,m=Math.hypot(dx,dz)||1,q=Math.min(1,96/m),f=clamp((dx*c+dz*s)*q-6,46,92),r=clamp((dz*c-dx*s)*q,-34,44);const n=mir?"fl":"fr";p[n+"f"]=lerp(p[n+"f"],f,res.touch);p[n+"r"]=lerp(p[n+"r"],mir?Math.min(r,34):r,res.touch)}
    // 爪子叠加
    if(!this.paw&&this.q.length&&(!this.dash||this.eta<.08))this.paw={n:this.q.shift(),t:0};
    let hitLegs=[];if(this.paw)hitLegs=this.swipe(dt,p,ev,c,s);

    // 带速度的衔接：从当前姿势和当前速度平滑过渡，不顿不跳
    if(this.off&&this.shown){const q=this.off,W=6.2/q.d;if(q.fresh){q.fresh=0;q.t=0;q.a={};q.b={};for(const k of KEYS){const a=this.shown[k]-p[k];let v0=this.vel?.[k]||0;const lim=Math.abs(a)*W*(a*v0>0?.45:1);v0=clamp(v0,-lim,lim);q.a[k]=a;q.b[k]=v0+W*a}}
      q.t+=dt;const f=Math.exp(-W*q.t);let m=0;for(const k of KEYS){const d=(q.a[k]+q.b[k]*q.t)*f;p[k]+=d;m=Math.max(m,Math.abs(d))}if(q.t>q.d&&m<.05)this.off=null}
    this.vel??={};if(this.shown)for(const k of KEYS)this.vel[k]=(p[k]-this.shown[k])/dt;this.shown={...p};

    // 惯性：加速时身体微微后坐，刹车时往前送，幅度封顶
    const l=this.ln,cap=(a,m)=>m*Math.tanh(a/m);for(let i=0;i<4;i++){const h=dt/4,k=1-Math.exp(-h/.03);l.vx+=(this.vx-l.vx)*k;l.vz+=(this.vz-l.vz)*k;l.gx+=((l.vx-l.fx)*280-l.gx*19)*h;l.gz+=((l.vz-l.fz)*280-l.gz*19)*h;l.fx+=l.gx*h;l.fz+=l.gz*h}
    const lx=l.fx-l.vx,lz=l.fz-l.vz,on=this.state==="free"&&this.seat==="stand"?1:0;this.lw=(this.lw||0)+(on-(this.lw||0))*ez(12);
    const X=cap((lx*c+lz*s)*.018,11)*this.lw,Y=cap((lz*c-lx*s)*.014,8)*this.lw;p.hf+=X*.3;p.cf+=X*.65;p.kf+=X*1.1;p.ku-=Math.abs(X)*.25;p.hp+=X*.011;p.hl-=Y*.014;p.ear+=Math.max(0,-X)*.018;
    // 小跳：被惊醒、急转
    const hop=this.hop<.28?15*Math.sin(Math.PI*this.hop/.28):0,tw=on*9*ss((Math.abs(this.w)-9)/6);p.lift+=hop+tw;

    // 眼先、头后、身再跟
    const still=this.asleep||["purr","wake","stretch"].includes(this.state),gx=ev.x+V.x*.09-this.x,gz=ev.z+V.z*.09-this.z,gd=Math.hypot(gx,gz),yy=this.yaw+(res.yaw||0)+this.carriage.turn(this,dt);
    const ang=gd>.45*R?wrap(Math.atan2(gz,gx)-this.yaw):0,at=lerp(this.seat==="stand"?.75:.3,1,this.att)*(this.busy?Cat.AIM[this.state]??1:1),cam=clamp(wrap(Math.PI/2-yy),-1,1),near=1-ss((gd-R*.8)/(R*1.6));
    const want=still?0:clamp(ang,-1,1)*.78*at*(Math.abs(ang)>2.6?.3:1)+cam*lerp(.42,Math.sin(yy)<.25?.44:.22,this.att)*(1-.35*Math.min(1,Math.abs(ang)));
    this.ex+=((still?0:clamp((ang-this.look)*1.5*at,-1.5,1.5))-this.ex)*ez(34);this.ey+=((still?0:-near*at*1.1)-this.ey)*ez(34);
    this.look+=(want-this.look)*ez(15);this.lookP+=((still?0:-near*at*.13)-this.lookP)*ez(12);
    if(on)p.pup=clamp(p.pup+.3*ss((vp-300)/900),0,1);

    const lid=this.blink<0&&p.open>.4?Math.abs(this.blink+.065)/.065:1,want2=Rig.eyeOf(look0??res.eye,p);this.face=this.face?Rig.eyeMix(this.face,want2,ez(this.state==="startle"?40:20)):want2;
    // 电脑：被打断时先合上再收起
    if(res.lap)this.lap={...res.lap};else if(this.lap){this.lap.open*=1-ez(16);if(this.lap.open<.25)this.lap.k-=dt*5;if(this.lap.k<=0)this.lap=null}
    this.bend+=(clamp(this.w*.0009,-.010,.010)-this.bend)*ez(16);
    this.feet(dt,p,yy,hitLegs,hop+tw);
    this.res=res;this.final=p;
    this.view={yaw:yy,pitch:res.pitch||0,bend:this.bend,lookYaw:this.look+this.carriage.shown.look,lookPitch:this.lookP,px:this.ex,py:this.ey,eye:this.face,lid,lap:this.lap,time:this.time,steps:this.state==="free"?LEGS.filter(n=>!hitLegs.includes(n)):null};
    this.view.tail=this.carriage.tail(this,dt,around)
  }

  match(run){let best=0,b=1e9;for(let i=0;i<24;i++){const g=stepPose(run,i/24,this.yaw),d=LEGS.reduce((m,n)=>{const f=this.ft[n];return f?m+(g[n+"f"]-f.lf)**2+2*(g[n+"u"]-f.lu)**2:m},0);if(d<b){b=d;best=i/24}}return best}

  /* 拍一下：身体动作叠加，爪子落点对准光点 */
  swipe(dt,p,dot,c,s){const {ss,lerp,clamp,KEYS,STAND}=Rig,w=this.paw,a=Acts.A[w.n],legs=PAW[w.n],big=w.n==="paws";w.t+=dt*(this.q.length?1.5:1);const t=Math.min(w.t,a.d),r=a.f(t),g=r.p,hit=r.hit;
    if(w.t>=hit&&!w.hit){w.hit={x:dot.x,z:dot.z};this.ev.push(["hit",r.paw,r.big])}
    const mv=this.go==="idle"?0:1;w.m=w.m==null?mv:w.m+(mv-w.m)*(1-Math.exp(-dt*18));const k=ss(w.t/.045)*(1-ss((w.t-hit-.14)/(a.d-hit-.14)));
    for(const q of KEYS){const n=q.slice(0,2);if(/^(f|b)[lr][fur]$/.test(q)){if(legs.includes(n))p[q]=lerp(p[q],g[q],k);else if(big)p[q]+=(g[q]-STAND[q])*(1-w.m)}else p[q]+=(g[q]-STAND[q])*(1-(big?.45:.4)*w.m)}
    const H=w.hit||dot,dx=H.x-this.x,dz=H.z-this.z,lf=dx*c+dz*s-6,lr=dz*c-dx*s,land=a.f(hit).p,e=ss((w.t-hit*.45)/(hit*.55))*(1-ss((w.t-hit-.08)/.12));
    let of=lf-land[legs[0]+"f"],or=lr-(big?0:land[legs[0]+"r"]);const m=Math.hypot(of,or);if(m>44){of*=44/m;or*=44/m}for(const n of legs){p[n+"f"]+=of*e;p[n+"r"]+=or*e}p.cf+=of*e*.22;p.kf+=of*e*.2;
    if(this.q.length&&w.hit&&w.t>hit+.07){this.paw={n:this.q.shift(),t:.03};this.ease(.08)}else if(w.t>=a.d){this.paw=null;this.idle=0}
    return legs}

  /* 踩实的脚：落地就钉在地上，身体移开一段才抬脚换步，对角错开 */
  feet(dt,p,yaw,busyLegs,air){const {ss,lerp,clamp}=Rig,c=Math.cos(yaw),s=Math.sin(yaw),lock=Cat.LOCK.has(this.state)&&air<1.5&&p.lift<(this.go==="run"?13:5),ez=k=>1-Math.exp(-dt*k),v=Math.hypot(this.vx,this.vz*.62)+Math.abs(this.w)*40,dur=clamp(.17-v*1.4e-4,.085,.17),cand=[];
    // In the float of a run a paw can be low under the body and still be off the ground.
    const raise=this.go==="run"?p.lift:0;
    let n0=0;for(const n of LEGS){const F=p[n+"f"],U=p[n+"u"],Q=p[n+"r"],wx=this.x+F*c-Q*s,wz=this.z+F*s+Q*c,f=this.ft[n]??={x:wx,z:wz,dx:0,dz:0,h:0,on:1};f.wx=wx;f.wz=wz;
      if(!lock||U+raise>14.5||busyLegs.includes(n)){f.st=null;f.on=0;const k=1-ez(busyLegs.includes(n)?34:22);f.dx*=k;f.dz*=k;f.h*=k}
      else if(f.st){const q=f.st;q.t=Math.min(1,q.t+dt/q.d);const ax=wx+clamp(this.vx*q.d*.5,-32,32),az=wz+clamp(this.vz*q.d*.5,-32,32),hold=q.ax==null?1:1-ss((q.t-.4)/.35);q.ax=q.ax==null?ax:lerp(q.ax,ax,hold);q.az=q.az==null?az:lerp(q.az,az,hold);const m=ss(q.t);f.dx=lerp(q.x,q.ax,m)-wx;f.dz=lerp(q.z,q.az,m)-wz;f.h=q.h*Math.sin(Math.PI*q.t);if(q.t>=1){f.st=null;f.h=0;f.on=1;f.x=wx+f.dx;f.z=wz+f.dz}else n0++}
      else{if(!f.on){f.on=1;f.x=wx+f.dx;f.z=wz+f.dz}f.dx=f.x-wx;f.dz=f.z-wz;f.h*=1-ez(30);if(this.slip>0){const k=1-ez(26*this.slip);f.dx*=k;f.dz*=k;f.x=wx+f.dx;f.z=wz+f.dz}cand.push([Math.hypot(f.dx,f.dz*.8),n,f])}}
    cand.sort((a,b)=>b[0]-a[0]);const calm=this.go==="idle"&&this.sp<30&&Math.abs(this.w)<.5,lim=calm?6:this.go==="run"?28:19,max=this.go==="run"?40:36;
    for(const [d,n,f] of cand)if(d>max||d>lim&&n0<2&&!this.ft[PAIR[n]].st){f.st={t:0,d:d>max?dur*.7:dur,x:f.x,z:f.z,h:clamp(4+d*.28,5,14)};n0++}
    for(const n of LEGS){const f=this.ft[n],l=Math.hypot(f.dx,f.dz);if(l>64){f.dx*=64/l;f.dz*=64/l}f.x=f.wx+f.dx;f.z=f.wz+f.dz;p[n+"f"]+=f.dx*c+f.dz*s;p[n+"r"]+=f.dz*c-f.dx*s;p[n+"u"]+=f.h;f.lf=p[n+"f"];f.lu=p[n+"u"]}}
}

;

// ─────── play.js ───────
// 「一起玩」独立运动层。屏幕坐标用 CSS 像素，行走、落脚和转身沿用机主原稿的地面坐标。
function createPlay(){
  const {CAM,THEME:T,EYES:E,TAU,clamp,lerp,ss}=Rig;
  const {sin,cos,PI,hypot,abs,atan2}=Math, S=.4, SA=sin(CAM), R=76;
  const gnd=(x,y)=>({x:x/S,z:y/(SA*S)}),scr=(x,z)=>[x*S,z*SA*S];
  const angle=(a,b)=>atan2(sin(b-a),cos(b-a));
  const phase=(t,a,b)=>ss((t-a)/(b-a)),pulse=(t,a,b,c,d)=>phase(t,a,b)*(1-phase(t,c,d));
  const face=side=>PI/2-.47*side, sideOf=()=>cos(cat.yaw)<0?-1:1;
  const lure={}, marks=[], hist=[], picture=new Picture();
  let cat,head,action,now,rest,pet,pause,close,cool,resting;
  let plantTime,orientation;
  // Compress onto the stance of seat ①, then release forefeet, haunch and
  // tail at different rates. The gait and look controllers keep running.
  function posture(dt,p,f,v){
    const launch=1-phase(now,.024,.267)
    const standalone=Seat.active()
    const sitting=standalone&&!action&&!cat.paw&&cat.seat==='sit'&&!cat.busy
    if(!plantTime&&sitting)orientation=cos(cat.yaw)>0?-1:1
    const step=dt/(sitting?.347:action?.kind==='home'?.125:.174)
    plantTime=clamp(plantTime+(sitting?step:-step),0,1)
    const sit=ss(plantTime),fold=standalone?0:launch
    const base=standalone?Math.max(launch,sit):0
    const alpha=Math.max(fold,base)
    if(!alpha)return
    const a=standalone?PI*.5+.31:PI*.5
    const aim=(v.yaw||0)+(v.lookYaw||0)+(f.hy||0)
    v.lookYaw=(v.lookYaw||0)+angle(aim,a)*launch
    f.hl=lerp(f.hl,standalone?-.146:0,launch)
    f.hp*=1-launch
    v.lookPitch=lerp(v.lookPitch||0,standalone?.06:0,launch)
    v.px*=1-launch;v.py*=1-launch
    v.eye=Rig.eyeMix(v.eye,E.smile,launch)
    v.hs=1+.075*base+.3*fold
    v.edge=p.dark?2.9+.54*fold+.35*base:0
    const press=pulse(now,.012,.091,.1,.233)
    v.shadow*=1-fold-.78*base
    v.theme={line:'#'+[62,68,82].map(n=>Math.round(n*(1-.79*alpha)).toString(16).padStart(2,'0')).join('')}
    v.plant=s=>{
      const {parts,pr,ca}=s
      const projected=(q,x,y,r,k=alpha)=>{
        const pt=pr(q)
        q[0]+=k*(x-pt[0]);q[1]+=k*(pt[1]-y)/ca;q[3]+=k*(r-q[3])
      }
      const limb=(q,x,y,r,k=alpha)=>projected(q,standalone?x*orientation:0,standalone?y:-75,standalone?r:8,k)
      const bias=phase(plantTime,.11,1)
      const hip=standalone?Math.max(launch,bias):fold
      const joint=[parts.body[0][0],...parts.body.map(h=>h[1])]
      for(const [j,q] of joint.entries()){
        const u=j/5
        limb(q,27-64*u,-36-54*u+6*press*u,40-11*u,lerp(hip,alpha,u))
      }
      for(const [key,l] of Object.entries(parts.legs)){
        const fore=key[0]==='f',near=(key[1]==='l')===(orientation>0)
        const x=fore?(near?-7:-42):(near?38:19)
        const y=fore?(near?1:-3):-14
        const k=fore?alpha:hip
        limb(l.top,x,-57+press*5,fore?19:23,k)
        limb(l.mid,x,-32,fore?15:21,k)
        limb(l.paw,x,y-3,fore?16:17,k)
        limb(l.toe,x-2,y,fore?15:17,k)
      }
      const tail=[parts.tail[0][0],...parts.tail.map(q=>q[1])]
      for(const [i,q] of tail.entries()){
        const u=i/(tail.length-1)
        const k=standalone?Math.max(1-phase(now,.015+.068*u,.211+.056*u),ss(plantTime+u*.09)*Math.min(1,plantTime*12)):fold
        limb(q,41+51*u,-40+9*u-16*u*u,12+3*u,k)
      }
      const [hx,hy]=pr(s.hc)
      const dx=((standalone?-27.65*orientation:0)-hx)*alpha
      const dy=((standalone?-139+12*press:-79.75)-hy)*alpha
      const shift=q=>{q[0]+=dx;q[1]-=dy/ca;return q}
      shift(s.hc);shift(parts.skullE.c)
      for(const q of parts.head.flat())shift(q)
    }
  }
  function start(x,y){
    cat=new Cat();
    const q=gnd(x,y);
    cat.warpTo(q.x,q.z,PI/2+.14);
    head=action=close=null; marks.length=hist.length=0;
    now=rest=pet=pause=plantTime=0; orientation=1;cool=.52;resting=false;
    park();
  }
  function toggleRest(){
    if(!cat || action?.kind==='home')return;
    resting=!resting;
    if(resting){
      if(action){action=null;cat.free(.18);}
      cat.dash=null;cat.paw=null;cat.q.length=0;cat.pivot=null;
      if(!cat.asleep){cat.seat='sit';cat.idle=1.1;cat.ease(.34);}
      pause=pet=0;close=null;hist.length=0;
      park();
    }else{
      if(cat.busy){if(cat.asleep)cat.hop=0;cat.free(.2);}
      if(cat.seat!=='stand'){cat.seat='stand';cat.ease(.17);}
      cat.idle=0;hist.length=0;cool=now+.72;
      park();
    }
  }
  function park(){
    [lure.x,lure.y]=scr(cat.ax,cat.az);lure.v=0;lure.lag=1;
  }
  // V30 的牵引。光标先走，眼神随后，脚步由 Cat.stride 按真实位移驱动。
  function chase(dt,x,y){
    const VM=1300*S, dx=x-lure.x, dy=y-lure.y,d=hypot(dx,dy*1.5);
    if(!lure.lag){
      if(d<=VM*dt*1.05){lure.x=x;lure.y=y;lure.v=d/dt;return}
      lure.lag=1; lure.v=Math.min(lure.v,VM);
    }
    lure.v=Math.min(VM,lure.v+VM*4.5*dt,70+d*6);
    const m=lure.v*dt;
    if(m>=d){lure.x=x;lure.y=y;lure.lag=0}
    else{lure.x+=dx/d*m;lure.y+=dy/d*m}
  }
  function recall(){
    if(!cat || action?.kind==='home')return;
    goHome();
  }
  function goHome(rate=1){
    const [x,y]=scr(cat.x,cat.z), side=sideOf();
    resting=false;
    action={kind:'home',x,y,t:0,side,rate};marks.length=0;
    cat.play('dive');
    cat.ease(.225);
  }
  function begin(kind,extra={}){
    const [x,y]=scr(cat.x,cat.z);
    action={kind,x,y,t:0,side:sideOf(),...extra};
    hist.length=0; pet=pause=rest=0; close=null;
    if(kind==='pounce')cat.play('pounce');
    else if(kind==='wash')cat.play('lick',{tailSide:action.side});
    else {cat.play('sit',{tailSide:action.side});cat.seat='sit'}
  }
  function resume(){
    cat.free(.18);action=null;park();hist.length=0;
    if(resting){cat.seat='sit';cat.idle=1.1;cat.ease(.34);}
    cool=now+.72;
  }
  // 记录反向的端点，忽略手抖的小折返；预判对方会回到哪一侧。
  function tease(){
    if(hist.length<4)return null;
    let last=hist[0],dir=0,flips=0,left=last.x,right=last.x,bottom=last.y,top=last.y;
    for(const m of hist){
      const dx=m.x-last.x;
      if(dir*dx>=0){
        if(!dir && abs(dx)>8)dir=Math.sign(dx);
        if(dir)last=m;
      }else if(abs(dx)>21){dir=-dir;last=m;flips++}
      left=Math.min(left,m.x);right=Math.max(right,m.x);bottom=Math.max(bottom,m.y);top=Math.min(top,m.y)
    }
    return flips>=2 && right-left>40 && right-left<660 && bottom-top<Math.max(90,(right-left)*.55)?
      {left,right,y:(top+bottom)/2,dir}:null;
  }
  function follow(dt,p,opt){
    if(resting){pause=pet=0;close=null;return null;}
    const [x,y]=scr(cat.x,cat.z), w=p.width,h=p.height;
    const last=hist.at(-1),dx=p.x-(last?.x??p.x),dy=p.y-(last?.y??p.y),step=hypot(dx,dy);
    const d=hypot(p.x-x,p.y-y), live=p.in!==false && !p.avoid;
    if(!live){hist.length=0; pause=0;}
    if(live && (!last||step>.15)){
      hist.push({t:now,x:p.x,y:p.y});
    }
    while(hist.length>1 && now-hist[1].t>1.1)hist.shift();
    if(hist.length>1 && hist[1].t-hist[0].t>.6)hist.shift();
    const still=now-(hist.at(-1)?.t??now);
    const sw=live && now>cool && still<.15 ? tease():null;
    const idle=cat.sp<30 && cat.gap<14 && !cat.dash && !cat.paw;
    rest=idle?rest+dt:0;
    if(live && !cat.paw && now>cool && !cat.busy){
      if(sw && hypot(x-(sw.left+sw.right)/2,y-sw.y)<195){
        const mid=(sw.left+sw.right)/2;
        const lunge=abs(x-mid)<18?sw.dir:Math.sign(mid-x);
        const intercept=lunge>0?sw.right:sw.left;
        begin('pounce',{side:lunge,tx:clamp(intercept,x-172,x+172),ty:clamp(sw.y,y-68,y+68)});
        return null;
      }
    }
    // 光标缓慢靠近脸时，先停步，再把脸颊轻轻送上去。不改变指针坐标或页面焦点。
    if(live && head && (rest>.105 || pause>0) && !cat.busy){
      const hx=head[0]-p.x,hy=head[1]-p.y,hd=hypot(hx,hy);
      const slow=step>.12 && step/dt<150+hd*5;
      if((slow && hd<65 && (hx*dx+hy*dy)>.3*step*hd) || (hd<27 && step>0 && step<15)){
        pause=.3;
        close??={x:lure.x,y:lure.y,side:Math.sign(p.x-head[0])||1,age:0,t:0};
        if(hd<26)close.touch=true;
      }
      if(close?.touch && hd<38)pause=.3;
    }
    pause=Math.max(0,pause-dt);
    pet+=((pause && close?.touch?1:0)-pet)*(1-Math.exp(-dt*12));
    if(!pause && pet<.01)close=null;
    if(close)close.age+=dt;
    if(close?.touch)close.t+=dt;
    let tx=clamp(p.x,48,w-48),ty=clamp(p.y,92,h-18);
    if(p.avoid){
      const r=p.avoidRect;
      tx=clamp(p.x+(p.x<w/2?78:-78),50,w-50);
      ty=clamp((r?.top??p.y-80)-36,94,h-20);
    }
    if(!p.in && !p.avoid){park();return null}
    if(cat.busy && !cat.asleep){
      if(cat.state==='shy' && d>100)cat.free(.18);
      else {park();return null}
    }
    if(cat.asleep && step>3){cat.free(.2);cat.hop=0}
    if(pause && close){opt.stay=1;opt.eye=gnd(p.x,p.y);return gnd(close.x,close.y)}
    chase(dt,tx,ty);
    if(lure.lag || ty!==p.y || tx!==p.x)opt.eye=gnd(p.x,p.y);
    return gnd(lure.x,lure.y);
  }
  function oval(g,x,y,rx,ry,fill){
    g.beginPath();g.ellipse(x,y,rx,ry,0,0,TAU);g.fillStyle=fill;g.fill();
  }
  function door(g,x,y,k,flat){
    if(k<.01)return;
    const a=(flat?38:17)*k,b=(flat?.92*SA:.44)*a;
    const rx=flat?a:b, ry=flat?b:a;
    for(const [e,c] of [[flat?3.4:2.7,T.edge],[flat?2:1.6,T.tint],[0,T.hole]])oval(g,x,y,rx+e*k,ry+e*k,c);
  }
  function ring(g,x,y,f,r){
    g.save();g.beginPath();g.globalAlpha*=.7*(1-f);const rad=4+(r-4)*(1-(1-f)**3);
    g.ellipse(x,y,rad,rad*SA,0,0,TAU);g.strokeStyle=T.tint;g.lineWidth=1.2;g.stroke();g.restore();
  }
  function look(v,p,eye,mix,side,down=0){
    v.eye=Rig.eyeMix(v.eye,E[eye],mix);
    v.lookYaw=lerp(v.lookYaw,-side*.17,mix);v.lookPitch=lerp(v.lookPitch,-down*.24,mix);
    v.px=lerp(v.px,side*1.14,mix);v.py=lerp(v.py,-down,mix);
  }
  function rotate(dt,yaw,speed){cat.yaw+=angle(cat.yaw,yaw)*(1-Math.exp(-speed*dt))}
  // 身体还在前移时，两只前脚先钉住落点。肩背越过前脚，后腿再收进来。
  function extension(a){
    return 41*phase(abs(a.tx-a.x),28,94)*pulse(a.t,.52,.705,.85,1.03);
  }
  function updateScene(dt,p,opt){
    const a=action,{kind,t,side}=a;
    if(kind==='home'){
      if(t<.31){
        rotate(dt,side===1?.55:PI-.55,18);cat.update(dt*1.88,null,opt);
      }else{
        if(!a.out){
          const home=gnd(p.homeX,p.homeY);
          cat.warpTo(home.x,home.z,PI/2-.24*side);cat.play('pop');a.out=true;
        }
        cat.update(dt*2.1,null,opt);
      }
      return;
    }
    if(kind==='pounce'){
      if(t<.49){
        rotate(dt,side===1?.46:PI-.46,14);
        opt.eye=t<.3?gnd(p.x,p.y):gnd(a.tx,a.ty);
      }else{
        const q=phase(t,.5,.87),reach=R+extension(a)*phase(t,.54,.815);
        const h=gnd(lerp(a.x,a.tx-reach*S*cos(cat.yaw),q),lerp(a.y,a.ty-reach*S*SA*sin(cat.yaw),q));
        cat.x=h.x;cat.z=h.z;
        if(t>=.88 && a.miss==null)a.miss=hypot(p.x-a.tx,p.y-a.ty)>22;
      }
      cat.update(dt,null,opt);
      return;
    }
    rotate(dt,face(side),15);
    cat.update(dt,null,opt);
  }
  function poseScene(p,f,v){
    if(!action){
      if(close){
        const {t:q,side:s,age}=close;
        const ear=pulse(age,0,.115,.25,.57);
        f[s>0?'earL':'earR']+=.46*ear;
        v.lookYaw=lerp(v.lookYaw,-s*.15,ear);
        if(pet<.01)return;
        const blink=pulse(q,.1,.35,.6,.97),rub=pulse(q,.28,.65,.76,1.28);
        const k=pet*rub;
        f.hl+=s*(.09*pet+.21*k);f.hp+=.12*k;f.ku+=10*k;
        f.kf+=s*cos(v.yaw)*16*k;f.cu+=3*k;f.k-=s*.0058*k;
        v.lookYaw=lerp(v.lookYaw,s*.24,pet);
        v.eye=Rig.eyeMix(v.eye,E.lick,blink*pet);
        v.lid=lerp(v.lid,1-.95*blink,pet);
      }
      return;
    }
    const a=action,{t,side,kind}=a;
    if(kind==='home'){v.tuck=a.out?1-phase(t,.37,.49):0;return}
    if(kind==='wash'){
      const r=pulse(t,.14,.34,1.04,1.32),sw=pulse(t,.4,.56,.6,.82)+.8*pulse(t,.85,.98,1.01,1.2);
      const paw=side>0?'fr':'fl';
      if(side<0){const m=Acts.mirror(f);for(const key of ['flf','frf','flr','frr','flu','fru'])f[key]=m[key]}
      f[paw+'f']=lerp(f[paw+'f'],87,r);f[paw+'r']=lerp(f[paw+'r'],side*(10+33*sw),r);
      f[paw+'u']=lerp(f[paw+'u'],86+46*sw,r);f.cover=r;
      f.hl=side*(.16*r+.11*sw);f.mouth=r*(1-sw)*(.48+.45*sin(t*24));f.ear+=.25*sw;
      look(v,f,'lick',r,0);
      v.eye=Rig.eyeMix(v.eye,E.smile,phase(t,1,1.26));
    }else if(kind==='pounce'){
      const k=pulse(t,.1,.22,.37,.47);
      for(let i=9;i<v.tail.length;i++){
        const u=(i-9)/8;
        v.tail[i][0]+=.55*k*u*sin(28*t-u);
      }
      const down=pulse(t,.07,.23,.47,.56);
      f.cu-=3*down;f.hu+=8*down;f.ku+=5*down;
      f.arch-=3*down;f.ear-=.12*down;
      const push=pulse(t,.52,.69,.77,.87), land=pulse(t,.77,.865,.915,1.035);
      f.lift+=10*push;
      const reach=extension(a),plant=pulse(t,.58,.765,.975,1.1);
      f.flf=lerp(f.flf,71+reach,plant);
      f.frf=lerp(f.frf,67+reach,plant);
      f.flu+=5*push;f.fru+=4*push;
      f.blu+=17*land;f.bru+=15*land;
      f.blf-=13*land;f.brf-=10*land;
      f.hu+=18*land;f.cu-=3*land;f.ku-=5*land;
      look(v,f,'alert',pulse(t,.1,.3,.91,1.13),0);
      v.lookYaw+=side*.45*pulse(t,.12,.27,.93,1.14);
      v.px=side*phase(t,.26,.42);
      if(a.miss===false)v.eye=Rig.eyeMix(v.eye,E.smile,phase(t,.9,1.14));
    }
  }
  function draw(g,dt,p){
    if(!cat)return true;
    dt=clamp(dt,.002,.05);now+=dt;
    const opt={reach:R,scale:S,sa:SA};
    if(p.avoid && action && action.kind!=='home')resume();
    let target=null;
    if(!action&&now>.092)target=follow(dt,p,opt);
    if(action){
      const ds=dt*(action.rate||1);
      action.t+=ds;
      updateScene(ds,p,opt);
    }
    else cat.update(dt,target,opt);
    const a=action,t=a?.t, kind=a?.kind;
    const f={...cat.final},v={...cat.view,v30:true,scale:S,edge:p.dark?2.9:0,dpr:g.getTransform().a,shadow:p.dark?0:.14};
    poseScene(p,f,v);
    posture(dt,p,f,v);
    v.alone=p.dark&&!a;
    const [x,y]=scr(cat.x,cat.z);
    const homeVisible=kind==='home'&&t>=.26;
    // Rings, takes and the way out of the seat change with the clock. The frame
    // after them always draws, or their last trace would stay on the canvas.
    if(a||marks.length||cat.ev.length||now<=.5||plantTime>0&&plantTime<1)picture.forget();
    else if(picture.same([Math.round(x*20),Math.round(y*20),plantTime,orientation,p.form,p.dark,frameCoat],f,v))return false;
    p.prepare(g,x,y,marks,homeVisible?[p.homeX,p.homeY]:a?.tx!=null?[a.tx,a.ty]:null);
    g.save();
    if(homeVisible){
      // 家里自始至终只有这一扇门。门先开，耳朵再从门里出来，落地完成后才释放舞台。
      g.save();g.translate(p.homeX,p.homeY-35)
      Alt.draw(g,clips.B143.id,.13+t-.31,{full:p.form==='full',dark:p.dark})
      g.restore()
    }
    if(kind==='home'&&a.out){
      g.restore()
      if(p.dark)lightPlay(g,frameCoat,p.homeX,p.homeY)
      // A job can end in the last few frames. Finish folding the laptop
      // beside the cat before handing the drawing back to the rail.
      if(!p.folding&&t>=(Seat.active()?1.172:1.11)){action=cat=null;return true}
      return false
    }
    if(kind==='home'){
      const k=pulse(t,.025,.105,.26,.31);
      door(g,a.x,a.y,k,true);
      if(t>.103){
        v.shadow=0;
        g.beginPath();g.rect(a.x-200,a.y-230,400,230);g.ellipse(a.x,a.y,38*k,38*k*SA*.92,0,0,PI);g.clip();
      }
    }
    g.translate(x,y);
    const out=Rig.draw(g,f,v);g.restore();
    if(p.dark){
      const remotePoint=kind==='home'&&t>=.26?[p.homeX,p.homeY]:null;
      lightPlay(g,frameCoat,x,y,remotePoint,out.box);
    }
    head=[x+out.head[0],y+out.head[1]];
    for(const [evt,n,big] of cat.ev.splice(0)){
      if(evt!=='hit' || a?.miss)continue;
      const {fl,fr}=out.paws;
      const pt=n==='fl'?fl:n==='fr'?fr:[(fl[0]+fr[0])/2,(fl[1]+fr[1])/2];
      marks.push({x:x+pt[0],y:y+pt[1]+6*S,start:now,r:big?36:21});
    }
    while(marks.length && now-marks[0].start>.44)marks.shift();
    for(const m of marks)ring(g,m.x,m.y,(now-m.start)/.44,m.r);
    if(kind==='home' && t>=.66){action=cat=null;return true}
    if(kind==='pounce' && t>1.07 && a.miss)begin('wash');
    else if(kind==='wash' && t>1.31 || kind==='pounce' && t>1.19)resume();
    return false;
  }
  return {start,draw,recall,toggleRest,
    clearsHome(x,y){return !!head&&(abs(head[0]-x)>123||abs(head[1]-y)>78)}
  };
}

;
const Lull=(()=>{
 let kind='',start=0,next=0,at=0,length=0,act=0,last=0,subtle=1,prev=0,order=0
 const ramp=x=>(x=Math.max(0,Math.min(1,x)),x*x*(3-2*x))
 let residual=null,releaseAt=0,weight=0
 // The head floats while it rests, and starts from its place each time.
 const float=t=>ramp(t/.58)*(1.78*Math.sin(1.26*t+.14*Math.sin(t*.63))+.31*Math.sin(t*1.58))
 /** Seconds until the floating head is `step` away from where it is drawn. */
 function floats(time,step){
   if(kind!=='head')return 0
   const t=time-start,from=float(t)
   let s=1/60
   while(s<1&&Math.abs(float(t+s)-from)<step)s+=1/60
   return s
 }
 function quiet(){kind='';last=0;prev=0;residual=null;weight=0}
 function leave(time,mode,instant){
   if(instant||mode!==kind){quiet();return}
   if(last){residual=last;last=0;releaseAt=time}
   weight=residual?1-ramp((time-releaseAt)/.206):0
   if(!weight)quiet()
 }
 function carry(m){
   const q=residual?.posture
   if(!weight||!q)return
   for(const k in q){
     if(k==='ears')m.ears=m.ears.map((v,i)=>v+weight*q.ears[i])
     else m[k]=(m[k]||0)+weight*q[k]
   }
 }
 function pose(time,mode,reduce){
   if(kind!==mode){
     quiet();start=time;kind=mode;next=start+1.12;length=act=0;order=0
   }
   if(reduce)return {rise:0,still:true}
   const t=time-start
   if(mode==='head'){
     return {rise:float(t),still:false}
   }
   if(time>=next){
     let roll=Math.random()
     const id=order===0?1:order===1?2:order===2?3:roll<.38?1:roll<.76?2:3
     act=id===prev?(id===3?1:2+(id===2?1:0)):id
     prev=act;order++;at=time
     length=[0,1.53,.78,3.54][act]
     subtle=.84+.21*Math.random()
     next=at+length+(order<3?1.83:3.3)+Math.random()*(order<3?1.32:5.1)
   }
   const u=time-at
   if(!act||u>=length)return {rise:0,still:true}
   const band=(a,b,c,d)=>ramp((u-a)/(b-a))*ramp((d-u)/(d-c))*subtle
   const tail=act===1?band(0,.56,.67,1.38)-.14*band(1.04,1.32,1.33,1.53):0
   const ear=act===2?band(0,.147,.182,.52)-.15*band(.34,.54,.55,.78):0
   const nap=act===3?band(.06,1.45,2,2.78)-.12*band(2.44,2.84,2.88,3.5):0
   const lid=act===3?band(0,.96,2.11,2.6):0
   const wake=act===3?band(1.95,2.14,2.22,2.66):0
   return {rise:0,still:false,posture:{
     soften:lid*1.21,dx:-2.9*nap,dy:10.8*nap,sy:1.96*nap,sx:-1.2*nap,
     angle:3.2*nap,pitch:-.24*nap,press:.25*nap,
     base:.84*tail,tx:-5.2*tail,ty:-17*tail,
     ears:[-13*ear-3*nap,2*ear+4*nap-10*wake]
   }}
 }
 return {quiet,leave,carry,floats,get rise(){return weight*(residual?.rise||0)},
   pose(t,mode,reduce){
     if(residual)quiet()
     return last=pose(t,mode,reduce)
   }}
})()
;
// ─────── tools-art.js ───────
/* doko 的随身工具。时间以秒计，所有动作都可逐帧回看。 */
const ToolArt=(()=>{
 const clips=[["plan",3.2],["paint",3.2],["search",3.2],["read",3.2],["edit",3.2],["code",3.2],["photo",3.2],["video",3.2],["audio",3.2],["data",3.2],["sort",3.2],["save",3.2],["dispatch",3.2],["auto",3.2],["inbox",3.2]]
 const pi=Math.PI,{sin,cos,abs,min,max}=Math
 const bound=x=>min(1,max(0,x)),smooth=x=>x*x*(3-2*x),mix=(a,b,k)=>a+(b-a)*k
 function draw(g,id,t,{dark=false,full=false}={}){
  if(!(t>0&&t<3.2))return
  const phase=(a,b)=>bound((t-a)/(b-a)), s=(a,b)=>smooth(phase(a,b)), wave=(a,b)=>sin(pi*s(a,b))
  const open=1-(1-phase(0,.34))**3,shut=phase(2.84,3.2)**2
  const ink=dark?'#4e556b':'#33394f',darkInk='#25293e',blue='#3974ed',teal='#18af98',paper='#fafbff'
  const line=(d,c,w)=>{g.strokeStyle=c;g.lineWidth=w;g.stroke(new Path2D(d))}
  const fill=(d,c)=>{g.fillStyle=c;g.fill(typeof d==='string'?new Path2D(d):d,'evenodd')}
  function disk(x,y,r,c,h=r){g.fillStyle=c;g.beginPath();g.ellipse(x,y,r,h,0,0,2*pi);g.fill()}
  function rr(x,y,w,h,r,c){if(!(w>0&&h>0))return;g.beginPath();g.roundRect(x,y,w,h,r);g.fillStyle=c;g.fill()}
  function grad(x,y,u,v,...colors){
   const f=g.createLinearGradient(x,y,u,v)
   colors.forEach((c,i)=>f.addColorStop(i/(colors.length-1),c));return f
  }
  function vertical(y,v,...colors){return grad(0,y,0,v,...colors)}
  function group(x,y,rot,fn){g.save();g.translate(x,y);if(rot)g.rotate(rot);fn();g.restore()}
  function alpha(k,fn){if(k>0){g.save();g.globalAlpha*=k;fn();g.restore()}}
  function crop(x,y,w,h,r,fn){g.save();g.beginPath();g.roundRect(x,y,w,h,r);g.clip();fn();g.restore()}
  function paperLeaf(x,y,w,h,r){
   rr(x,y+1.2,w,h,r,dark?'#a4adc0':'#bec8dc')
   rr(x,y,w,h,r,grad(x,y,x+w,y+h,'#f9fbff','#e0e7f5'))
  }
  g.save();g.lineCap=g.lineJoin='round'
  g.globalAlpha*=s(.015,.195)*(1-s(2.94,3.17))
  g.translate(3*(1-open)+3*shut,6*(1-open)+4*shut)
  g.rotate(.11*(1-open)+.06*shut)
  const k=.91+.09*open-.09*shut
  g.scale(k,k)
  switch(id){
   case 'plan':{
    // 灯丝先烧热，玻璃从里面亮起。光线有先后地收回，留下稳定的暖色。
    const hot=s(.83,.98)*(1-.18*s(2.69,3.12)), fil=s(.69,.91),rise=s(.82,1.09)
    group(0,1.1*wave(.51,.9)-1.8*rise+.7*s(1.09,1.51),-.105+.13*s(.53,1.14)-.03*s(1.14,1.72),()=>{
     const glass='M-6 10C-6 4.8 -13 4 -13 -5.4C-13 -12.6 -7.2 -18.2 0 -18.2C7.2 -18.2 13 -12.6 13 -5.4C13 4 6 4.8 6 10Z'
     disk(0,17.2,4.1,dark?'#687590':darkInk,3.7)
     rr(-6.2,7.7,12.4,11,4.3,grad(-6,0,6,0,'#6e7992','#9aa5b9','#586079'))
     rr(-6.5,12.75,13,2.1,1.05,'#42495e')
     fill(glass,grad(-8,-17,5,10,'#e7edf6','#b5c4d8','#93a7c2'))
     alpha(hot,()=>{
      const fire=g.createRadialGradient(-3,-8,1,-2,-6,16.8)
      fire.addColorStop(0,'#fff7a3');fire.addColorStop(.53,'#ffdc49');fire.addColorStop(.83,'#ffb82b');fire.addColorStop(1,'#f7981c')
      fill(glass,fire)
      alpha(.61*wave(.82,1.37),()=>fill(glass,vertical(-16,8,'#fff9a4','#ffda3d')))
     })
     // 两段卷曲相接，保留实心轮廓。
     const wire='M-2.5 9L-3 1C-3 -1 -6.2 -1.7 -6.2 -4.5C-6.2 -6 -4.9 -6.9 -3.6 -6.3Q-1.8 -5.5 0 -3.1Q1.8 -5.5 3.6 -6.3C4.9 -6.9 6.2 -6 6.2 -4.5C6.2 -1.7 3 -1 3 1L2.5 9'
     line(wire,'#7185a5',1.85)
     alpha(fil,()=>line(wire,'#fffef1',2.2))
     fill('M-9.9 -8C-9.7 -11.8 -6.1 -15.2 -2.6 -15.3C-1.4 -15.3 -1 -13.7 -2.3 -13.3C-5.2 -12.3 -6.9 -10.8 -7.8 -7.9C-8.2 -6.8 -10 -6.8 -9.9 -8Z','#ffffffcc')
     rr(-7.2,8,14.4,3.7,1.85,grad(-7,0,7,0,'#464e67','#67738d','#363e57'))
     rr(-4.8,9,3.9,1,1,'#becada')
     for(const [angle,delay] of [[-1.78,.08],[-1.15,.025],[-.57,0],[.61,.015],[1.18,.045],[1.8,.095]]){
      const a=s(.855+delay,1.075+delay),b=s(1.21+delay,1.73+delay)
      if(a-b<.12)continue
      group(0,-5.1,angle,()=>{
       const len=4.9*(a-b)
       rr(-1.28,-15.3-5*b-len,2.56,len,1.28,dark?'#ffdf62':'#ffb12b')
      })
     }
    })
    break
   }
   case 'paint':{
    // 拇指孔使用镂空，笔头蘸取蓝色，转腕，在留白处抹开。
    const dip=s(.36,.89),lift=s(.91,1.23),swipe=s(1.28,2.15),off=s(2.16,2.62)
    group(-1,3,-.13+.04*wave(.5,1.2)-.045*swipe,()=>{
     const wood='M18 1C18 9 10 15 2 16C-9 17 -19 11 -19 1C-19 -9 -10 -17 1 -16C9 -15.5 12 -10 8 -6C5 -3 9 -2 12 -3Q18 -5 18 1Z M8 4A3.5 3.3 0 1 0 15 4A3.5 3.3 0 1 0 8 4Z'
     group(.25,1.7,0,()=>fill(wood,'#c38850'))
     fill(wood,grad(-16,-14,10,13,'#fbe1b2','#edbe81'))
     for(let [x,y,c] of [[1,-10.5,'#ef5661'],[-7,-8.7,'#ff9924'],[-12.7,-2.2,'#00ae8e'],[-10.4,5.6,'#376af4']]){
      disk(x,y,3.2,c,3.05)
      disk(x-.8,y-1,.82,'#ffffff88',.59)
     }
     const sx=-4.2+10.5*swipe,sy=8.7-2.1*sin(swipe*pi)+.6*swipe
     if(swipe>0)crop(-6.2,3,sx+7.4,10,1,()=>{
      fill('M-5.7 9.3Q-3.5 3.1 5.1 6.6Q7.5 7.6 7.9 10.3C4.8 8.7 2.1 9 -1 10.7Q-5 12.9 -5.7 9.3Z','#356bed')
     })
     const bx=mix(4,-10.4,dip)+6.2*lift+10.5*swipe+2*off
     const by=mix(-.9,5.6,dip)-5*wave(.9,1.35)+(sy-5.6)*lift-8.5*off
     group(bx,by,.62+.39*dip-.54*lift-.09*swipe+.26*off,()=>{
      fill('M-2 -11L-1.65 -26.4Q0 -29.6 1.65 -26.4L2.15 -11Z',dark?'#929db7':'#3c435e')
      rr(-2.1,-15.5,4.2,7.1,.9,grad(-2,0,2,0,'#9eacbf','#f7fcff','#8594ab'))
      fill('M0 1C-1 -1 -5 -2.3 -2 -8.8L2 -8.8Q5 -4 0 1Z','#85513b')
      alpha(s(.78,.96),()=>fill('M0 1Q-3.2 -1.6 -3 -4Q-.7 -5 2.8 -3.5Q2 -1 0 1Z',blue))
     })
    })
    break
   }
   case 'search':{
    const found=s(1.69,2.16)
    group(-3,-.7,-.08,()=>{
     paperLeaf(-14.6,-17,29.2,34,4)
     const lines=()=>{
      rr(-10,-12,12,3,1.5,ink)
      for(let i=0;i<4;i++)rr(-10,-5+5*i,[20,15,18,9][i],2.1,1.05,i===2?'#799fe8':'#a4b4ce')
      rr(-10,5,17*found,2.1,1.05,blue)
     }
     lines()
     const x=-6+11*s(.35,1.08)-8*s(1.18,1.88)+1.3*found,y=-7+2*s(.35,1)+11*s(1.11,1.83)
     group(x,y,.04*wave(.32,1.25),()=>{
      group(0,0,-.79,()=>{
       rr(-1.8,7,3.6,8,1.8,ink)
       rr(-3,12,6,11.4,3,grad(-3,0,3,0,'#385fbf','#568bff'))
      })
      disk(0,0,10.7,darkInk)
      disk(0,0,9.9,'#4c5c7a')
      disk(0,0,8.1,'#f6fcff')
      g.save();g.beginPath();g.arc(0,0,8,0,2*pi);g.clip()
      g.scale(1.57,1.57);g.translate(-x,-y);lines();g.restore()
      disk(0,0,8,'#77bfff28')
      line('M-5.8 -1.9Q-5 -4.8 -1.9 -5.8','#fff',1.8)
     })
    })
    break
   }
   case 'read':{
    const turn=s(.59,2.12),fold=cos(pi*turn),lift=sin(pi*turn)
    group(0,2,-.035+.07*turn,()=>{
     for(let side of [-1,1]){
      g.save();g.scale(side,1)
      fill('M0 -11Q10 -16 19 -13Q21 -12.5 21 -10L21 13Q21 16 18 15.5Q8 14 2 17H0Z','#d65445')
      fill('M0 -11Q8 -16 18 -15Q19 -15 19 -13L19 12Q8 11 0 15Z','#a8b5ce')
      fill('M0 -11Q7 -16 17 -16Q18 -16 18 -14L18 10Q7 10 0 14Z',grad(0,0,18,0,'#bbc3d8','#f9f6ef','#fffaec'))
      for(let n=0;n<4;n++)line('M4 '+(-7+n*4)+'q5 -2 10 -2',n===0&&side>0?'#f17b52':'#c0c8d4',1.45)
      g.restore()
     }
     fill('M-12.8 3L-8.1 3V16L-10.5 14.2L-12.8 16.5Z','#f2714b')
     if(abs(fold)>.012){
      g.save();g.scale(fold,1)
      const top=-16-7.2*lift
      fill('M0 -11Q8 '+(top-1)+' 18 '+top+'L18 '+(10-5*lift)+'Q8 '+(10-5*lift)+' 0 14Z',grad(0,0,18,0,'#bdc4d6','#faf6ee','#fffdf7'))
      for(let i=0;i<4;i++)line('M4 '+(-7+4*i-2*lift)+'q5 '+(-2-4*lift)+' 10 '+(-2-4*lift),i===0?'#6889d8':'#c7cfdb',1.45)
      g.restore()
     }
    })
    break
   }
   case 'edit':{
    group(-2,1,-.08,()=>{
     rr(-15.7,-17.7,31.4,37,4.6,'#526aa7')
     paperLeaf(-15.4,-18,29.6,34.5,3.9)
     rr(-10.5,-12,10,2.9,1.5,ink)
     for(let y of [-5,.5,10])rr(-10.5,y,y<2?20:15,1,1,'#b2c1dc')
     const u=s(.59,2.14),x=-10+18*u
     const curve=v=>6.1-4.4*Math.exp(-120*(v-.26)**2)+1.35*sin(v*5*pi)-2.2*v
     const y=curve(u),touch=s(.29,.59),back=s(2.12,2.7)
     if(u>0){
      g.beginPath();g.moveTo(-10,curve(0));for(let i=0;i<=u*55;i++)g.lineTo(-10+18*i/55,curve(i/55))
      g.lineTo(x,y);g.strokeStyle=blue;g.lineWidth=2.2;g.stroke()
     }
     group(x+3*(1-touch)+1.3*back,y-7*(1-touch)-6*back,.73+.05*sin(2*pi*u)-.24*u+.12*back,()=>{
      fill('M0 1L-3.2 -5.1L-2 -9H2L3.2 -5.1Z','#f8b437')
      rr(-.57,-4.8,1.14,5,.6,'#73512d');disk(0,-4.4,.94,'#73512d')
      rr(-2.9,-26,5.8,18.9,2,dark?grad(-3,0,3,0,'#425585','#738aba','#425180'):grad(-3,0,3,0,'#202b54','#435485','#263053'))
      rr(-3,-9,6,1.65,.5,'#ffce59');rr(-2.9,-22.8,5.8,1.45,.5,'#ffce59')
     })
    })
    break
   }
   case 'code':{
    const cursor=s(.41,.9)+s(1.02,1.34)+s(1.38,1.77)+s(1.96,2.35)
    group(0,0,-.045+.045*s(.32,.68),()=>{
     rr(-21,-15.5,42,34,5,dark?'#76829c':'#a6b1ce')
     rr(-21,-17,42,34,5,dark?'#343b57':'#282e46')
     rr(-21,-17,42,7.7,[5,5,0,0],'#515c7b')
     for(const [x,c] of [[-16,'#ff827e'],[-11.6,'#ffd270'],[-7.2,'#6addc5']])disk(x,-13.2,1.34,c)
     line('M-11 -4L-15 -1L-11 2M-3 -4L1 -1L-3 2','#7ee2cf',2.1)
     rr(5,-2,11,2.3,1.2,'#c2b3ff')
     for(const [i,x,w,c] of [[0,-11,7,'#f4b872'],[1,-1,4,'#f3f5ff'],[2,6,6,'#aeb8ff'],[3,-11,11,'#79dcc4']]){
      rr(x,i===3?10:5,w*bound(cursor-i),2.24,1.1,c)
     }
     const x=cursor<=1?-11+10*cursor:cursor<=2?-1+7*(cursor-1):cursor<3?6+8*(cursor-2):-11+13*(cursor-3)
     alpha(1-.97*wave(2.4,2.94),()=>rr(x,cursor<3?3:8,1.6,6.3,.55,'#fff'))
    })
    break
   }
   case 'photo':{
    // 沿卡片纵轴翻面，过中线时只留下纸厚。
    const u=s(.63,1.72),z=sin(u*pi),revealed=u>.5
    group(0,.5-2*z,-.14+.29*u,()=>{
     const w=max(.05,abs(cos(u*pi)))
     g.transform(w,0,.055*z,1,0,0)
     rr(-17.9,-19,35.8,40,3.2,'#9baac1')
     rr(-18,-20,36,40,3.2,vertical(-20,20,'#d7dfed','#f7f8fc','#e2e8f2'))
     crop(-15,-17,30,28,1.7,()=>{
      rr(-15,-17,30,28,1,revealed?vertical(-16,8,'#ffa48e','#ffdb8c'):vertical(-17,9,'#568be5','#a0e4ed'))
      if(!revealed){
       disk(-7,-9,3.5,'#fff6d7')
       fill('M-17 9L-4 -4Q-2 -6 0 -3L14 10L14 14H-17Z','#3f86ab')
       fill('M-16 11L7 -7Q9 -9 11 -6L16 0V13H-16Z','#21586e')
       fill('M3 -4L7 -7Q9 -9 11 -6L13 -3L8 -4L6 -2Z','#e8faff')
      }else{
       disk(6,-6-2*s(1.6,2.32),5,'#fff2bd')
       fill('M-16 0Q-9 -8 2 -2T16 -4V12H-16Z','#be555a')
       fill('M-16 5Q-8 7 3 2T16 2V13H-16Z','#744668')
       fill('M-16 8Q-9 5 -1 8T16 7V14H-16Z','#323650')
      }
     })
    })
    break
   }
   case 'video':{
    const u=s(.49,2.37)
    crop(-21,-16.5,42,26,4.5,()=>{
     rr(-21,-16.5,42,26,4.5,ink)
     for(let i=0;i<19;i++){
      const x=-23+5*i-34*u
      for(let y of [-15,5.5])rr(x,y,3,2.5,.6,'#e2e9fa')
     }
     for(let i=-1;i<=2;i++){
      const x=i*34-34*u
      group(x,-3.6,0,()=>{
       crop(-15,-7.8,30,15.6,1.3,()=>{
        rr(-15,-7.8,30,15.6,1.3,i===1?'#9273ea':'#3a74ce')
        disk(-8+13*u,-3,3.1,'#fff3b1')
        fill('M-16 5Q-11 -3 -2 1T16 0V9H-16Z',i===1?'#6d3fa5':'#295192')
        fill('M-16 6L-8 4L2 6L13 0L17 1V10H-16Z','#342f55')
       })
      })
     }
    })
    rr(-19,14,38,3.3,1.65,dark?'#5a6273':'#cad3e5')
    rr(-19,14,3+33*u,3.3,1.65,'#f45765')
    disk(-16+32*u,15.65,3.4,'#f45765')
    break
   }
   case 'audio':{
    const active=s(.32,.62)*(1-s(2.52,2.89)),pos=-1.4+3*s(.38,2.67)
    const color=grad(-20,0,20,0,'#ee4c6e','#fa6557','#a356df')
    for(let i=-5;i<=5;i++){
     const a=.18+.82*Math.exp(-3.6*(i/5-pos)**2),pulse=.26+.74*(.5+.5*sin(13*t+i*1.59+.13*i*i))
     const h=4.7+(1-.12*abs(i))*(13+23*pulse)*(1-active*.9+active*a)
     rr(i*4-1.58,-h/2,3.16,h,1.58,color)
    }
    break
   }
   case 'data':{
    const bars=[16,27,22,35]
    rr(-21,16,42,2.8,1.4,dark?'#6f7a90':'#b8c3d6')
    for(let i=0;i<4;i++){
     const h=4+(bars[i]-4)*s(.33+i*.205,1.02+i*.205)-((i===1)?6:0)*s(1.9,2.24)+(i===2?6:0)*s(2.04,2.45)
     const y=13.6-h
     rr(-18.5+i*10,y,7.3,h,2.4,[vertical(y,14,'#83b5ff','#558ce4'),vertical(y,14,'#63ddc1','#23b398'),vertical(y,14,'#60c5ec','#288ad8'),vertical(y,14,'#546bde','#4249b5')][i])
    }
    break
   }
   case 'sort':{
    group(0,2,-.06+.06*s(1.75,2.42),()=>{
     fill('M-20 13V-14Q-20 -18 -16 -18H-7Q-5 -18 -3 -15L-1 -13H15Q19 -13 19 -9V13Q19 17 15 17H-16Q-20 17 -20 13Z','#d68b27')
     for(let i=0;i<3;i++){
      const u=s(.42+.31*i,1.36+.31*i),z=sin(pi*u),d=i-1
      group(2.5*d*(1-u),1+u*3-7*z,d*(.22-.18*u),()=>{
       rr(-14,-17,28,28,2.8,['#4ea88f','#76a4f0','#f8f7ee'][i])
       if(i===2){
        rr(-10,-13.6,12,2,1,'#7e90b0')
        rr(-10,-9,19,1.6,.8,'#bcc5d8')
       }
      })
     }
     const a=s(1.81,2.33)
     g.save();g.transform(1,0,-.165+.15*a,1,2.53-2.3*a,0)
     rr(-20,-3-6*a,39,20+6*a,4,vertical(-6,17,'#ffdd7b','#ffb535'))
     rr(-15,1.2-6*a,10,2.2,1.1,'#fff2bd')
     g.restore()
    })
    break
   }
   case 'save':{
    // 半边夹臂绕到胶囊背面，压下后纸条一起跟着提起。
    const arrive=s(.56,1.41),tug=wave(1.58,2.23),release=s(2.42,2.74)
    group(0,-1.75*tug,-.15+.05*arrive-.06*tug,()=>{
     const x=3+6*(1-arrive),y=-5-6*(1-arrive)-tug
     const bend='M-6 3L-6 -5C-6 -12 5 -12 5 -5L5 11C5 18 -5 18 -5 11V0C-5 -4 1.1 -4 1.1 0L1.1 10'
     group(x,y,-.035,()=>line(bend,'#8292ae',3.3))
     rr(-21,-8,42,23,11.5,'#5945ca')
     rr(-21,-10,42,23,11.5,vertical(-10,13,'#9b8dfc','#7462e7'))
     rr(-15,-1.3,7+release,2.9,1.45,'#e8e2ff')
     group(x,y,-.035,()=>{
      const front='M-6 -5C-6 -12 5 -12 5 -5L5 11C5 18 -5 18 -5 11V0C-5 -4 1.1 -4 1.1 0L1.1 10'
      line(front,'#4b439c55',4.3);line(front,'#667b9e',3.1)
      line(front,grad(-3,-12,4,20,'#c9d1e4','#ffffff','#eaf0ff'),2.35)
     })
    })
    break
   }
   case 'dispatch':{
    const branches=[[-15.5,-13.5,'#637bec'],[0,-13.5,'#eb7950'],[15.5,-13.5,'#15b49e']]
    const common=s(.39,.89)
    rr(-1.55,2,3.1,10,1.55,dark?'#606b81':'#c9d1e2')
    rr(-1.55,11-10*common,3.1,10*common,1.55,blue)
    for(let i=0;i<3;i++){
     const [x,y,c]=branches[i],a=s(.75+i*.24,1.25+i*.24),b=s(1.13+i*.24,1.46+i*.24)
     const d='M0 3C0 -2 '+x+' 6 '+x+' -9'
     line(d,dark?'#606b81':'#c9d1e2',2.65)
     if(a>0){
      g.save();g.setLineDash([30*a,40]);line(d,c,2.65);g.restore()
     }
     group(x,y-.9*wave(1.08+i*.24,1.47+i*.24),0,()=>{
      rr(-6,-5.7,12,11.4,4.9,dark?'#69758e':'#bac6db')
      alpha(b,()=>{
       rr(-6,-5.7,12,11.4,4.9,c)
       rr(-2.8,-1.65,1.7,3.3,1,'white');rr(1.1,-1.65,1.7,3.3,1,'white')
      })
     })
    }
    rr(-8.5,6.4,17,15,6.8,ink)
    for(let x of [-3,3])rr(x-1.2,12,2.4,4.1,1.2,'#9ccaff')
    break
   }
   case 'auto':{
    const tick=s(.48,2.07),swing=s(2.06,2.16)*(1-s(2.23,2.53))*sin((t-2.03)*46)
    group(0,2,.038*swing,()=>{
     for(const flip of [-1,1]){
      g.save();g.scale(flip,1)
      group(11,15,-.48,()=>rr(-2.3,-4,4.6,9,2.3,dark?'#7786a5':ink))
      group(12,-13,.65+.1*swing,()=>{
       rr(-1.4,-2,2.8,6,1.4,ink)
       fill('M-7 -3Q-6.4 -9 0 -9Q6.4 -9 7 -3Q7 -1 5 -1H-5Q-7 -1 -7 -3Z','#fa6558')
      })
      g.restore()
     }
     disk(0,0,17.7,'#cb4346')
     disk(0,-1.2,17.3,vertical(-18,16,'#ff8374','#f45c56'))
     disk(0,-1,14.6,'#fff9ee')
     for(let i=0;i<4;i++)group(0,-1,i*pi/2,()=>rr(-.85,-13.2,1.7,2.9,.85,'#b0a99e'))
     group(0,-1,1.55+tick*pi/6,()=>rr(-1.55,-8.2,3.1,9.8,1.5,darkInk))
     group(0,-1,-2*pi*(1-tick),()=>rr(-1.2,-11.1,2.4,13.4,1.2,darkInk))
     disk(0,-1,2.45,'#f06147')
    })
    break
   }
   case 'inbox':{
    const a=s(.41,.96),b=s(.91,1.79),c=s(2.16,2.72)
    group(0,5,-.075+.05*b,()=>{
     rr(-20,-12,40,28,4,'#3979d6')
     const flap='M-20 -8Q-20 -12 -16 -12H16Q20 -12 20 -8L3 3Q0 5 -3 3Z'
     function hinge(){
      g.save();g.translate(0,-10);g.scale(1,cos(a*pi));g.translate(0,10)
      fill(flap,a>.5?'#699df2':'#8cbbff');g.restore()
     }
     if(a>.5)hinge()
     group(0,10-17*b+3*c,.055*b,()=>{
      rr(-15,-18,30,21,2.7,'#c0d7ee')
      rr(-15,-19,30,21,2.7,'#fff9ee')
      rr(-11,-15,10,2.4,1.2,ink)
      rr(-11,-10.2,15,1.8,.9,'#a4b2c9')
      rr(-11,-6,21,1.8,.9,'#a4b2c9')
      rr(6,-15.7,5.5,6.2,1.4,'#f67b58')
     })
     fill('M-20 -8L0 3L20 -8V12Q20 16 16 16H-16Q-20 16 -20 12Z','#4d8eef')
     fill('M-20 12L-3 0Q0 -2 3 0L20 12Q20 16 16 16H-16Q-20 16 -20 12Z','#6ca8fa')
     if(a<=.5)hinge()
    })
    break
   }
  }
  g.restore()
 }
 return {clips,draw}
})()

;

// ─────── feline.js ───────
// doko 的日常动作谱。所有姿势只随片段时间变化，暂停、后退、逐帧或重播时落在同一个画格。
// 坐姿与动作共用一副骨架。身体跟随面部动作转移重心，四爪有独立的落地位置。
// 全身默认：洗到一半，听见你。动作只取片段时间，不读取麦克风或光标。
function Signature(g,t,dark){
 const {POSE:P,EYES:E,eyeMix,ss,lerp:L}=Rig, e=(a,b)=>ss((t-a)/(b-a)), w=(a,b,c,d)=>e(a,b)*(1-e(c,d))
 const settle=w(.35,.76,3.18,3.74),bend=w(.53,1.13,1.93,2.47)
 const stroke=w(1.04,1.53,1.67,2.21),touch=w(.97,1.24,1.65,1.98)
 const take=w(.62,1.03,2.93,3.44),press=w(.46,.66,.7,.95),down=w(3.24,3.46,3.46,3.71)
 const ear=w(1.71,1.83,1.88,2.26),tip=w(1.89,2.04,2.07,2.37)
 const listen=w(1.93,2.37,2.84,3.61),smile=e(2.46,2.70)
 const curl=w(.68,1.52,1.9,2.71)*-.33+w(3.27,3.81,3.87,4.57)*.84
 let eye=eyeMix(E.smile,E.lick,w(.54,.97,1.8,2.12))
 eye=eyeMix(eye,E.alert,w(1.91,2.033,2.46,2.616))
 eye=eyeMix(eye,E.smile,smile)
 const p={...P.sit,signature:true,tl:1.35,lean:5.8*settle-15.6*bend-4.5*stroke,support:-5.2*settle,
   hu:36-1.4*press-.9*down,cu:66-10*bend-4*press-4*down+2*listen,
   kf:24+10*bend,ku:118-16*bend-5.4*press-3.3*down+2*listen-4*touch,
   hl:.20*bend+.12*stroke-.21*listen,earL:.17*bend+.54*ear-.12*tip,earR:.045*bend-.065*listen,
   hp:-.15*bend+.034*listen,hy:-.24*bend-.10*listen,curl,cover:take,
   swing:take,fru:12,flu:12+69*take,
   wristX:11.6+take*(39+17*stroke+7*listen)+10*press+4*w(3.05,3.32,3.34,3.55),
   wristY:7.03+take*(-47-10*stroke-5*bend+7*listen)+4*down}
 const v={scale:.46,yaw:Math.PI/2,eye,dpr:2,shadow:.112,edge:dark?2.83:0,tail:Still.tail(0)}
 g.save();g.translate(0,36);const b=Rig.draw(g,p,v);g.restore()
 const s=Rig.solve(Seat.pose(p,v),v),project=q=>{const a=s.pr(q);return [.46*a[0],36+.46*a[1]]}
 if(Seat.active())return One.hits
 return {head:project(s.hc),earL:project(s.parts.head[2].at(-1)),earR:project(s.parts.head[1].at(-1)),tail:[Seat.tip[0]*.46,36+Seat.tip[1]*.46],full:true}
}


// 片段之外的收势。只在真实播放到末尾后走这一段，拖动进度条仍回到所选原画格。
function lowerPaws(g,D,dark,id,t,full){
 const {ss,POSE,EYES:E,lerp:L,eyeMix}=Rig,step=(a,b)=>ss((t-a)/(b-a))
 if(id==='dive'&&t<.26)return Feline.draw(g,'peek',t*2.19,{full,dark})
 return Feline.draw(g,'pop',id==='peek'?.235+t*1.62:.014+(t-.26)*2.33,{full,dark})
}

const Still=(()=>{
 const {PI,sin,cos,abs}=Math,{POSE:P,ss,lerp:L,CAM}=Rig
 const front=PI/2,S=.46,Y=36,ca=cos(CAM),sa=sin(CAM)
 function base(i){
   return [4.04-.97*ss((i-3)/10)-.016*ss((i-12)/5),1.12+1.05*i/17+1.60*ss((i-5)/13)]
 }
 function tail(t,amount=0){
   return Array.from({length:18},(_,i)=>{
     const z=i/17,curl=ss((z-.37)/.63),tip=ss((z-.71)/.29)
     const v=typeof amount==='function'?amount(t-.20*curl):amount
     const [e,ang]=base(i)
     return [e-v*(.48*curl+.28*tip),ang-v*(.18*curl+.40*tip),0]
   })
 }
 function draw(g,id,t,f,v,dx,dy,props={}){
   const a=(a,b,s=t)=>ss((s-a)/(b-a)),w=(start,rise,hold,end,s=t)=>a(start,rise,s)*(1-a(hold,end,s))
   const wave=(t0,t1,t2,s=t)=>w(t0,t1,t1,t2,s)
   let x=dx,up=-dy,load=0,left=0,right=0,flick=()=>0,rake=0,curl=0
   const pose={...P.sit,tl:1.35,earL:f.earL,earR:f.earR,ear:f.ear,hp:f.hp,hl:f.hl}
   const yaw=v.yaw||front
   const look=yaw-front+(v.lookYaw||0)
   switch(id){
     case 'hello':
       load=wave(.15,.34,.75);x-=1.3*load
       flick=q=>.34*wave(.47,.94,1.59,q)
       break
     case 'wink':
       right=w(.16,.43,.73,1.19)*.58;x+=1.9*right
       flick=q=>.29*wave(.27,.53,1.11,q)
       break
     case 'wide':
       left=right=-.35*w(.1,.35,1.15,1.64)
       flick=q=>.41*wave(.13,.51,1.86,q);break
     case 'peekSide':
       x-=look*6.5;flick=q=>.27*wave(.18,.62,1.26,q)-.26*wave(1.37,1.87,2.68,q)
       break
     case 'notify':
       left=.55*wave(.16,.43,.86);x-=1.6*left
       flick=q=>.52*wave(.18,.51,1.22,q)-.1*wave(.96,1.37,1.81,q)
       break
     case 'hear':
       x-=2.3*w(.11,.56,1.89,2.38);load=.72*wave(.86,1.08,1.34)
       flick=q=>.3*wave(.86,1.13,1.79,q);break
     case 'doze':
       load=w(.18,.79,2.95,3.57);rake=load*7;curl=load*.13
       flick=q=>-.56*w(.42,1.35,2.96,3.53,q)
       break
     case 'typeIn':case 'typeHold':case 'typeEnd':{
       const h=q=>id==='typeHold'?1:id==='typeIn'?a(.19,.51,q):1-a(.52,1.10,q)
       x-=1.82*h(t);rake=h(t)*2.24
       flick=q=>.2*h(q)+(id==='typeIn'?.31*wave(.23,.46,.95,q):0)
       break
     }
     case 'earL':case 'earR':{
       const side=id==='earL'?-1:1
       x-=side*1.97*wave(.12,.34,.82);load=.42*wave(.15,.28,.66)
       flick=q=>side*.34*wave(.18,.38,.93,q)
       break
     }
     case 'nuzzle':
       load=.55*wave(.71,1.21,1.79);rake=3.1*load
       flick=q=>.47*w(.58,1.16,1.5,2.08,q)-.21*wave(1.72,2.14,2.6,q)
       break
     case 'shy':{
       const h=props.hand,peek=props.peek
       x+=2.08*h-2.86*peek
       load=.67*h-.47*peek;rake=5*h
       pose.cover=h
       const tx=x-11.6-10.2*peek,ty=Y+S*(24*sa-118*ca)+dy+3.8+11.4*peek
       pose.frf=L(26,84,h)
       pose.frr=L(13,-tx/S-1,h)
       pose.fru=L(12,((Y-ty)/S+84*sa)/ca-6,h)
       flick=q=>-.39*w(.21,.56,1.17,1.77,q)+.48*wave(1.1,1.54,2.31,q)
       break
     }
   }
   // 先取表情时间点，再按承重、折腕和抬胸调整身体。
   pose.kf+=rake
   pose.ku+=(up*.91/S+rake*sa)/ca
   pose.lean=-x/S
   pose.cu+=up*.91-4.3*load;pose.cf+=rake*.47+2*load
   pose.arch+=load*1.7;pose.hu-=1.38*load
   pose.flf+=2.5*load+left*8;pose.flu+=left*6
   pose.frf+=2.5*load+right*8;pose.fru+=right*6
   pose.flr-=load*1.6
   pose.tl-=curl
   if(Seat.active()){
     const press=(a,b,c)=>wave(a,b,c)
     const loadOn=(bias=1)=>{pose.support=7*bias;pose.lean+=4*bias}
     const bow=(k,m=1)=>{pose.ku-=12*k*m;pose.kf+=7*k;pose.sink=k;pose.cf+=6*k;pose.cu-=7*k;pose.hu-=2*k}
     switch(id){
       case 'hello':{
         const nod=press(.14,.30,.65)
         bow(nod,.44);pose.hp-=.038*nod;pose.cu+=4*press(.59,.92,1.24)
         pose.curl=.41*press(.54,1.03,1.57);break
       }
       case 'wink':{
         const shrug=w(.21,.4,.66,1.28)
         pose.support=-4*shrug;pose.lean-=2.7*shrug;pose.cu+=1.8*shrug
         pose.flu+=6*shrug;pose.flf+=3*shrug;pose.fru=12;pose.frf=26
         break
       }
       case 'wide':{
         const tall=w(.15,.36,1.43,1.98)
         pose.ku+=3*tall;pose.kf-=5*tall;pose.cu+=5*tall;pose.cf-=4*tall
         pose.curl=.61*press(.23,.45,1.28);break
       }
       case 'peekSide':{
         const watch=w(.23,.51,1.02,1.55)-w(1.48,1.77,2.18,2.74)
         pose.lean+=5*watch;pose.support=-5*watch
         pose.cu-=3*Math.abs(watch);pose.kf+=6*Math.abs(watch);break
       }
       case 'notify':{
         const snap=press(.088,.29,.74)
         pose.lean+=5*snap;pose.kf-=7*snap;pose.cu+=4*snap;pose.cf-=3*snap
         pose.frr+=2*press(.16,.45,.96);pose.curl=.72*press(.29,.52,.81)
         break
       }
       case 'hear':{
         const h=w(.18,.46,1.49,2.14)
         pose.support=4.2*h;pose.cu+=3*h;pose.kf+=8*h;pose.lean-=5*h
         pose.curl=-.27*h;break
       }
       case 'doze':{
         // 前爪先卸力向里收，困到下巴沾胸又勉强提一下。
         const fold=w(.42,1.25,2.73,3.44),nod=press(1.2,1.58,1.94),pull=press(1.55,1.85,2.55)
         bow(fold,.81);pose.ku+=-6*nod+5*pull;pose.hp+=.061*pull-.063*nod
         pose.flu+=fold*4;pose.frf-=fold*11;pose.flf-=fold*7;pose.curl=.51*fold
         break
       }
       case 'typeIn':case 'typeHold':case 'typeEnd':{
         const watch=id==='typeHold'?1:id==='typeIn'?a(.23,.56):1-a(.47,.97)
         pose.lean-=4*watch;pose.cu+=2.8*watch;pose.cf+=4*watch
         pose.kf+=5*watch;pose.support=-3*watch
         if(id==='typeEnd'){bow(.51*press(.56,.81,1.19));pose.curl=-.35*press(.66,.97,1.42)}
         break
       }
       case 'earL':case 'earR':{
         const s=id==='earL'?-1:1,p=press(.145,.31,.835)
         pose.support=-s*4*p;pose.lean+=s*2*p;pose.ku-=4*p;pose.cu-=5*p
         pose.curl=.35*press(.28,.5,.88);break
       }
       case 'nuzzle':case 'stroke':{
         const into=w(.22,.68,1.34,1.99),cheek=pose.hl/.264
         pose.cu+=4*into;pose.ku+=4*into;pose.lean-=6*cheek;pose.cf+=6*into
         pose.support=5*cheek;pose.curl=.36*press(.47,1.32,2.3);break
       }
       case 'shy':{
         const brace=w(.08,.38,2.05,2.68)
         loadOn(brace);bow(.42*brace);pose.lean+=5*brace-4*props.peek
         pose.fru+=11*props.hand-11*props.peek;pose.frr+=3*props.hand+9*props.peek;pose.hl+=.13*props.hand;pose.kf+=5*props.hand
         pose.flf+=4*brace;pose.flr-=3.1*brace;break
       }
     }
   }
   const view={...v,yaw:front,lookYaw:look,scale:S,dpr:2,shadow:.112,edge:v.edge?2.83:0,tail:tail(t,flick)}
   g.save();g.translate(0,Y);Rig.draw(g,pose,view);g.restore()
   const s=Rig.solve(Seat.active()?Seat.pose(pose,view):pose,view),point=q=>{const [x,y]=s.pr(q);return [x*S,y*S+Y]}
   if(Seat.active())return One.hits
   return {head:point(s.hc),tail:Seat.active()&&Seat.tip?[Seat.tip[0]*S,Y+Seat.tip[1]*S]:point(s.tip),earL:point(s.parts.head[2].at(-1)),earR:point(s.parts.head[1].at(-1)),full:true}
 }
 function rest(g,full,dark){
   if(full)return draw(g,'idle',0,P.sit,{eye:Rig.EYES.smile,edge:dark},0,0)
   return Feline.draw(g,'idle',0,{dark})
 }
 return {draw,rest,tail,base}
})()

;
const Feline=(()=>{
 const {POSE:P,THEME:T,CAM,clamp,lerp,ss,EYES:E,eyeMix,mix}=Rig, A=Acts.A;
 const {PI,sin,cos,abs,max,min,sqrt}=Math,front=PI/2,SA=sin(CAM),CA=cos(CAM);
 const S=.39,H=.52;
 const ease=(t,a,b)=>ss((t-a)/(b-a));
 const arc=(t,a,b,c,d)=>ease(t,a,b)*(1-ease(t,c,d));
 const bodyOnly=id=>rest.has(id)||id==="tailTip"||id==="tailGate";

 const rest=new Set(['sit','lick','loaf','drowsy','wake','stretch'])
 const doorIds=new Set(['hold','dive','peek','pop','dragDoor','warp'])
 const egg=new Set(['lostBrush','wrongFish','selfPat','tailGate'])
 const eye=(a,b,k)=>eyeMix(typeof a==='string'?E[a]:a,typeof b==='string'?E[b]:b,k);
 const home=(t)=>({...P.sit,tp:3.54,ty:.99,tw:.29,tc:-.033,tk:-.1*sin(t*1.7),tb:0,ku:118+1.25*sin(t*2.26)});
 function draw(g,id,t=0,opt={}){
   if(id!=='pop')t=max(0,t);
   const S=(opt.full&&(doorIds.has(id)||id==='selfPat')||id==='tailGate')?.46:.39;
   const full=!!opt.full||rest.has(id)||id==='tailTip'||id==='tailGate';
   const dark=!!opt.dark,edge=dark?(full?3:2.65):0;
   const coat={...T,edge:dark?T.edge:'transparent'};
   const u=(a,b)=>ease(t,a,b),w=(a,b,c,d)=>arc(t,a,b,c,d);
   let info=null;
   function ellipse(x,y,rx,ry,c){
     if(rx<=0 || ry<=0)return;
     g.fillStyle=c;g.beginPath();g.ellipse(x,y,rx,ry,0,0,PI*2);g.fill();
   }
   function rect(x,y,b,h,r,c){
     g.fillStyle=c;g.beginPath();g.roundRect(x,y,b,h,r);g.fill();
   }
   function haze(x,y,r,k=.15){
     g.save();g.translate(x,y);g.scale(r,5);
     const gr=g.createRadialGradient(0,0,0,0,0,1);
     gr.addColorStop(0,'rgba(24,31,45,'+k+')');gr.addColorStop(1,'rgba(24,31,45,0)');
     ellipse(0,0,1,1,gr);g.restore();
   }
   function mitt(x,y,k,r=0,pad=0,under=false){
     if(k<.03)return;
     const s=.47*k;
     g.save();g.globalAlpha*=ease(k,.03,.26);
     if(!dark&&under)ellipse(x,y,20*s,19*s,T.cov);
     Rig.mitt(g,coat,x,y,s,r,pad);g.restore();
   }
   function tube(x,y,a,b,c,d,X,Y,r){
     g.save();g.lineCap='round';g.beginPath();g.moveTo(x,y);g.bezierCurveTo(a,b,c,d,X,Y);
     for(const e of (rimColour()?[1.14,0]:[0])){g.lineWidth=2*(r+e);g.strokeStyle=e?rimColour():pelt?.body.left[0]||T.body;g.stroke()}
     g.restore();
   }
   function gate(x,y,k,vertical=false,a=vertical?19:(full?37:43)){
     if(k<.065)return;
     g.save();g.globalAlpha*=ease(k,.065,.29);
     const rx=vertical?a*.44:a,ry=vertical?a:a*.355;
     for(const [e,c] of [[3.15,T.edge],[1.88,T.eye],[0,T.hole]]){
       if(e>3&&!dark)continue;
       ellipse(x,y,(rx+e)*k,(ry+e)*k,c);
     }
     g.restore();
   }
   // 前门沿遮掉另一侧，遮挡面与门心共用一个椭圆。
   function through(x,y,k,a,dir,paint){
     if(k<=.002)return;
     g.save();g.translate(x,y);
     if(dir)g.rotate(dir*PI/2);
     const A=a*k,B=A*(dir?.44:.355);
     g.beginPath();g.moveTo(-240,-200);g.lineTo(240,-200);g.lineTo(240,0);
     g.ellipse(0,0,A,B,0,0,PI);g.lineTo(-240,0);g.closePath();g.clip();
     if(dir)g.rotate(-dir*PI/2);g.translate(-x,-y);paint();g.restore();
   }
   // 背景、前后爪及耳尖都跟着同一个投影位置走。
   function paint(f,v={},x=0,y=full?34:3.1,isFull=full){
     const s=isFull?S:H;
     const view={yaw:front,scale:s,dpr:2,shadow:isFull?.135:0,eye:E.smile,edge,...v};
     if(isFull&&['tailTip','startle','excite'].includes(id))view.seated=true;
     if(isFull&&['drowsy','sit','lick','loaf','wake','stretch'].includes(id)){
       view.seated=view.stance=true;view.load=0
     }
     if(!isFull){
       f={...f,kf:0,k:0,ku:118,lift:0,roll:0,sq:0};
       const rise=opt.rise??Lull.rise;
       Flow.floorLight(g,0,x*.65,rise,view.floor??1);
       y-=rise;
       y+=118*CA*s;
       view.only='head';view.shadow=0;
     }
     g.save();g.translate(x,y);
     const out=Rig.draw(g,f,view);
     g.restore();
     const sk=Rig.solve(Seat.accepts(f,view)?Seat.pose(f,view):f,view),project=q=>{const a=sk.pr(q);return [x+s*a[0],y+s*a[1]]};
     const ear=i=>project(sk.parts.head[i].at(-1));
     if(isFull&&Seat.accepts(f,view)){info=One.hits;return out}
     info={head:[x+out.head[0],y+out.head[1]],earL:ear(2),earR:ear(1),tail:isFull?(Seat.accepts(f,view)&&Seat.tip?[x+s*Seat.tip[0],y+s*Seat.tip[1]]:project(sk.tip)):null,full:isFull};
     return out;
   }
   function daily(){
     let f=home(t),v={yaw:front},x=0,y=full?34:3.1,eyes=E.smile,lid=1;
     let paws=0,spread=0,pad=0,hand=0,peek=0;
     if(id==='idle'){
       const a=clamp(opt.px||0,-1,1),b=clamp(opt.py||0,-1,1);
       const k=max(abs(a),abs(b));
       v.lookYaw=-a*.36;v.lookPitch=-b*.19;v.px=-a;v.py=-b;
       f.earL=.17*max(0,a-.4);f.earR=.17*max(0,-a-.4);
       f.hl=-.036*a;eyes=eye('smile','alert',min(1,k*1.35));
     }else if(id==='alert'){
       const look=w(.12,.31,1.04,1.31)-w(1.15,1.44,2.02,2.4);
       const glance=w(.04,.15,.98,1.2)-w(1.06,1.23,2.01,2.23);
       const k=w(.04,.22,2.1,2.38);
       v.px=-1.36*glance;v.lookYaw=-look*.42;v.lookPitch=.09*look;v.py=.61*glance;
       f.earL=-.13*k+.21*w(1.23,1.38,1.45,1.72);f.earR=-.12*k+.17*w(.16,.3,.37,.6);
       f.hl=-.06*look;f.ku+=5*k;y-=2.2*k;eyes=eye(eyes,'alert',k);
     }else if(id==='earL'||id==='earR'){
       const a=id==='earL',side=a?-1:1,k=w(.09,.19,.25,.56),wink=w(.13,.22,.39,.65);
       f[a?'earR':'earL']+=.64*k-.1*w(.44,.56,.59,.82);
       f.hl=side*.12*w(.15,.35,.41,.86);y+=1.5*k;
       eyes=eye(eyes,'alert',w(.03,.13,.59,.97));
       eyes=eye(eyes,a?E.wink:Rig.eyeFlip(E.wink),wink);
       v.lookYaw=-side*.19*w(.04,.25,.6,1);v.px=-side*.9*w(.02,.16,.5,.9);
     }else if(id==='blink'||id==='relax'||id==='stroke'||id==='nuzzle'){
       const rub=id==='nuzzle',pet=id==='stroke',blink=id==='blink',l=id==='relax';
       const side=rub&&opt.dx<0?-1:1;
       const stroke=pet?w(.23,.67,.72,1.21)-.86*w(1.1,1.58,1.71,2.17):0;
       const tilt=rub?w(.43,1.03,1.22,1.91):l?w(.12,.56,.96,1.45):stroke;
       const close=rub?w(.29,.59,1.09,1.7):pet?w(.18,.56,1.58,2.07):w(.21,.63,.91,1.45);
       const ear=rub?w(.03,.17,.28,.53):pet?.6*abs(stroke):l?.33*close:0;
       f[side>0?'earL':'earR']=.48*ear;f.hl=side*tilt*.264;f.hp=.093*tilt;f.ku+=6*tilt;
       if(full)f.k-=side*.0042*tilt;
       x+=side*(rub?(full?4:6.5):2.2)*tilt;y-=tilt*3.1;
       v.lookYaw=side*(tilt*(rub?.26:.14)-ear*.14);v.px=-.5*ear*side;
       eyes=eye(eyes,'alert',blink?w(0,.14,1.55,1.97):rub?w(.02,.16,.24,.48):0);
       eyes=eye(eyes,'lick',close);lid=1-.83*close;
       if(l||rub)eyes=eye(eyes,side>0?'wink':Rig.eyeFlip(E.wink),l?w(1.45,1.66,1.88,2.13):w(1.92,2.08,2.23,2.5));
     }else if(id==='shy'){
       hand=w(.17,.52,2.11,2.58);peek=w(1.04,1.31,1.9,2.23);
       const k=w(.04,.34,2.38,2.75);
       f={...f,hp:-.08*hand,hl:.21*k-.13*peek,ear:.2*hand,frf:lerp(f.frf,94,hand),fru:lerp(f.fru,121-32*peek,hand),frr:lerp(f.frr,27+14*peek,hand),cover:hand};
       eyes=eye(eyes,'shy',k);eyes=eye(eyes,'wink',peek);
       v.px=-.51*peek;y+=2.5*k;
     }else if(id==='excite'||id==='startle'||id==='tailTip'){
       const yay=id==='excite',tail=id==='tailTip';
       const q=t-(tail?.18:0),jump=ease(q,yay?.44:.12,yay?1.01:.51);
       const up=sin(PI*jump),ground=yay?arc(q,.98,1.09,1.12,1.36):arc(q,.47,.56,.61,.9);
       const dip=yay?w(.15,.32,.35,.53):arc(q,.045,.105,.109,.21);
       const perk=yay?w(.02,.36,1.56,1.91):arc(q,.02,.16,1.12,1.48);
       paws=yay?w(.32,.62,1.03,1.38):arc(q,.05,.18,.68,1.01);
       spread=(yay?10:4)*paws;pad=1;
       f=mix(f,P.stand,max(up,dip));f.lift=up*(yay?41:31);f.ku+=4*perk-9*(dip+ground);
       f.sq=.092*(ground+dip);f.hu+=up*3;f.ear=(yay?-.06:.44)*perk;
       f.hl=yay?.09*sin(13*t)*perk:0;
       for(const side of [-1,1]){
         const n=side>0?'fr':'fl';
         f[n+'f']=lerp(f[n+'f'],76,paws);f[n+'u']=lerp(f[n+'u'],(yay?103:87)+side*6*up,paws);
         f[n+'r']=lerp(f[n+'r'],(yay?72:65)*side,paws);
       }
       f.hu+=5*up;f.blu=lerp(f.blu,5,up);f.bru=lerp(f.bru,5,up);f.blf=lerp(f.blf,2,up);f.brf=lerp(f.brf,2,up);f.blr=lerp(f.blr,-25,up);f.brr=lerp(f.brr,25,up);
       f.pad=paws;f.tp=3.54-.39*up;f.ty=.99+.21*up;f.tw=.29-.13*up;f.tc=-.033-.065*up;f.tb=0;f.tk=-.09*sin(t*1.7)+1.12*up;eyes=eye(eyes,yay?'smile':'startle',perk);
       if(!full)y+=-up*(yay?16:12)+5*(ground+dip);
       if(tail){
         const back=w(.54,.92,1.35,1.94),flick=w(.12,.24,.35,.79);
         v.lookYaw=.73*back;v.px=1.28*back;v.lookPitch=-.12*back;f.hl=-.14*back;
         f.tk+=1.03*flick;f.tc-=.105*flick;
         eyes=eye(eyes,'curious',w(1.14,1.33,1.68,2.04));
       }
     }
     if(full&&id!=='tailTip')f.tk+=.11*sin(t*3.2)*w(0,.24,.88,1.34);
     v.eye=eyes;v.lid=lid;
     if(full&&['idle','shy','earL','earR','nuzzle','stroke'].includes(id)){
       f.k=0
       info=Still.draw(g,id,t,f,{...v,edge},id==='nuzzle'?x*1.49:x,y-34,{hand,peek});return
     }
     paint(f,v,x,y);
     if(paws>.01&&!full)for(let s of [-1,1])mitt(x+s*(28+spread),y+24-25*paws+s*2*sin(t*12),paws,.29*s,pad);
     if(hand>.01&&!full)mitt(x-13-11*peek,y+23-hand*18+13*peek,hand*1.13,.21,0,true);
   }
   // 小门内、外共用同一只右爪的轨迹。腕部经过近门的后沿，再由远门的前沿显露。
   function portalPaw(self){
     const x=self?0:-53,y=full?34:3.1;
     const small=w(.19,.48,1.87,2.17),far=w(.51,.78,1.68,1.93);
     const up=w(.37,.91,1.53,1.99),out=w(.7,1.03,1.45,1.72);
     const tap=w(1.04,1.21,1.26,1.5);
     const watch=w(.08,.3,1.93,2.36);
     const near=x+(Seat.active()&&self?38:46),ny=full?16:20;
     const gx=self?-49:45,gy=self?(full?(Seat.active()?-54:-49):-44):-1;
     const f=home(t);
     f.flf=lerp(f.flf,83,up);f.flr=lerp(f.flr,-130,up);f.flu=lerp(f.flu,67,up);
     f.hl+=self?-.12*tap:.085*up-.19*tap;f.earR+=self?.56*tap:0;f.ku-=6*tap;
     const peek=self?w(.69,.99,1.6,1.98):0,turn=watch-2*peek;
     const v={yaw:front,lookYaw:-turn*.41,lookPitch:self?.21*peek-.06*watch:-.09*watch,px:-turn*1.09,
       eye:eye(eye('smile','alert',watch),self?'confuse':'wink',w(1.14,1.36,1.7,2.18))};
     if(self&&full){
       f.tl=1.35;v.tail=Still.tail(t,.55*tap-.36*up)
       if(Seat.active()){
         const brace=w(.26,.64,1.47,2.09)
         f.support=-6*brace+10*up;f.cu+=5*brace;f.kf+=8*brace;f.ku-=5*tap
         f.curl=.63*w(.94,1.24,1.36,1.86)
       }
       f.flr=lerp(-13,Seat.active()?-94:-122,up);f.flu=lerp(12,75,up)
       f.cu-=3*up;f.cf+=4*up;f.frf+=6*up;f.lean=-5.5*up+4*tap;
     }

     gate(near,ny,small,true,17);
     const fore=()=>{
       paint(f,v,x,y+(!full?3*tap:0));
       if(!full)mitt(x+26+26*up,ny+11-12*up,1.05*ease(up,0,.43),-.2);
     };
     if(small>.05)through(near,ny,small,17,-1,fore);else fore();
     gate(gx,gy,far,true,17);
     if(out>0){
       const dx=-17+(self?(full?47:42):55)*out;
       const dy=out*(self?(-7+15*tap):(-9+22*tap));
       through(gx,gy,far,17,1,()=>{
         const r=5.44;
         tube(gx-16,gy,gx+3,gy,gx+.62*dx,gy+dy-6*out,gx+dx,gy+dy,r);
         g.save();g.translate(gx+dx,gy+dy);
         if(dark){
           g.save();g.beginPath();g.rect(-3,-10,12,20);g.clip();ellipse(0,0,7.92,7.56,T.edge);g.restore();
         }
         ellipse(0,0,6.78,6.42,pelt?.body.mitt||T.body);
         g.rotate(PI*.39+tap*.51);g.scale(.377,.377*(1-tap*.66));g.globalAlpha*=1-.81*tap;
         const pad=pelt?.pad||T.eye;ellipse(0,4,6.6,5.2,pad);for(const b of [-7,0,7])ellipse(b,b?-4.6:-6.8,2.6,2.6,pad);
         g.restore();
       });

     }
   }
   // 先压肩，再扎入。入门后段给尾根、尾尖不同的相位，出口爪子压住外沿。
   function portals(){
     const hold=id==='hold',dive=id==='dive',peek=id==='peek',pop=id==='pop',tail=id==='tailGate',warp=id==='warp';
     const short=hold||dive||peek||pop;
     const touch=!warp&&(opt.dx!=null||opt.dy!=null);
     const seat=full&&(opt.full||tail),a=seat?41:full?37:43,fy=34;
     const ox=short||touch?0:warp?-52:-34;
     const enter=hold||dive||!short;
     let q=warp?t*1.2:dive?t+.22:t;

     let gap=tail?.54:0;
     if(enter){
       const squeeze=arc(q,0,.36,hold?.97:.51,hold?1.43:.67);
       const open=arc(q,.18,.46,hold?1:1.16+gap,hold?1.33:1.44+gap);
       const narrowed=tail?arc(q,1.04,1.25,1.56,1.84):0;
       const size=open*(1-.65*narrowed);
       if(q<1.44+gap||hold){
         gate(ox,fy,size,false,a);
         if(q<1.33+gap||hold){
           const catAt=()=>{
             const s=hold?0:ease(q,.42,.64);
             const progress=hold?0:ease(q,.43,1.08);
             const divePose=A.dive.f(.10+.4*progress);
             const drop=hold?0:ease(q,1.16+gap,1.32+gap);
             const wig=sin((q-.99)*(tail?17:33))*arc(q,.97,1.08,1.19+gap,1.31+gap);
             const arcBack=arc(q,.58,.684,.801,.929);
             const h=home(q),body=mix(h,P.crouch,squeeze*.79);
             body.sq=.062*squeeze;
             let f=mix(body,divePose.p,s);
             f.tl*=1-.19*s;f.tk+=wig*1.34;
             f.lift-=s*(19+90*drop+22*arcBack);f.ear+=.12*squeeze;
             let eye0=eye('smile','alert',squeeze);
             eye0=eye(eye0,'startle',progress);
             const v={yaw:front-.83*max(squeeze*.61,s),pitch:full?divePose.pitch*s:0,shadow:full?.135*(1-open):0,floor:1-ss(open/.35),
               eye:eye0,lookPitch:-.28*squeeze-.11*s,px:-.49*s,py:-.54*squeeze};
             if(!full){
               const drift=hold?0:arc(q,.42,.62,.64,.91);
               const fall=hold?0:ease(q,.66,1.1);
               const faceY=3.1+squeeze*8-12*drift+99*fall;
               f.hl=-.21*s;
               if(!hold&&q>1.12)return;
               if(hold||q<.86){
                 const k=arc(q,.16,.37,hold?1.04:.6,hold?1.33:.79);
                 for(const sign of [-1,1])mitt(ox+sign*(27+5*drift),faceY+23+30*progress,k,.08*sign);
               }
               paint(f,v,ox+3*progress,faceY);
             }else if(seat){
               const low=squeeze,drift=hold?0:arc(q,.42,.62,.64,.91),fall=hold?0:ease(q,.66,1.1);
               const curl=hold?0:ease(q,.54,.96),bend=hold?0:ease(q,.75,1.05)
               const delay=hold?0:ease(q,.81,1.19+gap)
               const tip=hold?0:ease(q,1.11+gap,1.30+gap)
               const weight=arc(q,.16,.37,hold?1.04:.6,hold?1.33:.79)
               const press=.74*low+.26*weight
               const C={...P.sit,ear:f.ear,earL:f.earL,earR:f.earR,hl:-.21*s,hp:f.hp,
                 cf:12+12*press+15*curl,cu:66-16*press+6*drift+12*curl,
                 hu:36+6*low+25*curl+13*bend,arch:6+6*low,hf:-22+18*bend,
                 ku:118-38*low+26*drift-11*curl,kf:24+12*low+29*curl,
                 flr:-13-29*weight,frr:13+29*weight,flf:26+14*weight+16*curl,frf:26+13*weight+16*curl,
                 flu:12+9*weight+19*drift,fru:12+10*weight+20*drift,
                 blr:-34+21*curl,brr:34-21*curl,blu:12+40*bend,bru:12+38*bend,
                 tl:1.35-.07*curl,lift:-151*fall-18*delay-171*tip,lean:-5*s}
               if(Seat.active()){
                 C.sink=.66*press;C.curl=-.37*weight;C.support=-4.2*weight
                 C.frf+=6*weight;C.flu-=6*weight;C.ku+=5*drift
                 C.cu-=5.4*press;C.kf+=8*press;C.hf+=9*bend;C.ku-=21*curl;C.hp-=.46*curl
               }
               const theta=front-v.yaw
               v.yaw=front;v.lookYaw=-theta;v.pitch=0;v.seated=true;v.dive=curl
               v.tail=Still.tail(q,.53*low).map(([e,y],i)=>{
                 const z=i/17,b=hold?0:ease(q,.41+.24*z,.93+.18*z)
                 return [lerp(e,2.36-.85*delay-.68*z*z+.38*sin(z*5+q*6)+wig*z*z*.99,b),lerp(y,1.54,b),0]
               })
               paint(C,v,ox+3*progress,36)
               if(progress>.9)info=null
             }else{
               const shift=s*lerp(-5,-8,progress);
               paint(f,v,ox+shift,fy);
               if(progress>.9)info=null;
             }
           };
           if(size>.02&&!hold&&q>.49)through(ox,fy,size,a,0,catAt);
           else catAt();
         }
       }
     }
     if(hold||dive)return;
     const begin=peek?.02:pop?-.54:warp?1.09:1.50+gap;
     const release=peek?3:pop?.37:warp?1.49:2.95;
     const since=t-begin-(opt.arrive?.389:0),d=t-release-(opt.arrive?.389:0);
     if(since<0)return;
     const open=(peek&&opt.entered?1:ease(since,0,.235))*(1-ease(d,.43,.73));
     const peeking=ease(since,.11,warp?.33:.43);
     const emerge=ease(d,.056,.322),flight=arc(d,.06,.286,.31,.51);
     const land=arc(d,.446,.58,.62,.834);
     const settle=ease(d,.54,1.03);
     const glance=warp?0:arc(since,.36,.59,.76,1.01)-arc(since,.86,1.09,1.18,1.47);
     const lookBack=peek||opt.arrive?0:arc(d,.58,.77,.89,1.15);
     const moving=short?0:warp?53:lerp(13,40,ease(since,.38,1.09));
     const X=touch?clamp(opt.dx||0,-77,77):moving;
     const Y=fy+(touch?clamp(opt.dy||0,-16,18):0);
     const anchor=peek?1:1-ease(d,0,.19);
     gate(X,Y,open,false,a);
     const show=()=>{
       if(!peeking)return;
       const k=sin(3.2*since)*1.3*anchor;
       const f=mix(home(t),A.pop.f(lerp(.21,.49,emerge)).p,emerge*(1-settle));
       const start=full?Y+44:Y+50;
       const center=full?Y-10:Y-12;
       const target=full?Y:Y-31;
       const back=seat&&Seat.active()?ease(d,.126,.532):touch?ease(d,.16,.517):0;
       const side=touch&&X>0?1:-1;
       const look=glance*anchor+side*lookBack;
       const v={yaw:front,lookYaw:-.39*look,px:-.99*look,py:.11,lookPitch:.035,
         tuck:(1-emerge),edge,shadow:full?.135*settle:0,floor:full?0:settle,
         eye:eye(eye('ask','smile',emerge),'curious',lookBack)};
       if(opt.arrive){const k=ease(d,.76,1.15);v.py*=1-k;v.lookPitch*=1-k;v.edge=lerp(v.edge,dark?(full?2.83:2.65):0,k)}
       f.hl=.09*look+.09*land;
       f.lift=0;f.sq=.09*land;f.ear+=.19*land;
       f.tp=3.54;f.tc=-.033;f.tw=.29;f.ty=.99;f.tb=0;f.tk=.31*flight-.27*land;
       const pos=lerp(lerp(start,center,peeking)+k+(full?38:0),target,emerge)-flight*(full?14:12)+land*4+arc(d,.002,.048,.065,.14)*3;
       if(seat){
         const weight=arc(d,.06,.31,.409,.65)
         const fore=arc(d,.15,.36,.45,.58)
         const C={...P.sit,hl:f.hl,hp:f.hp,ear:f.ear,earL:f.earL,earR:f.earR,
           tl:1.35,ku:118-12*land+3*flight,hu:36+5*weight-3*land,
           kf:24+3*land,cf:12+5*weight,cu:66-9*land,arch:6+5*land,
           flu:12+15*weight-10*fore,fru:12+12*weight-10*fore,
           flf:26+14*weight,frf:26+11*weight,flr:-13-5*land,frr:13+5*land,
           blu:12+17*weight,bru:12+19*weight,blr:-34+13*weight,brr:34-13*weight,
           lean:-4*look}
         const settle=arc(d,.58,.79,.83,1.29)
         v.tail=Still.tail(t,.37*settle-.41*weight)
         v.tuck=1-ease(d,.17,.48)
         const y0=lerp(Y+47,Y-12,peeking)+k+46.4
         const y1=lerp(y0,Y+2,emerge)-12*flight+arc(d,.002,.048,.065,.14)*3
         if(Seat.active()){
           const pad1=arc(d,.19,.42,.48,.74),pad2=arc(d,.265,.485,.55,.81)
           C.flu-=5*pad1;C.fru-=4*pad2;C.flf+=9*pad1;C.frf+=7*pad2
           C.support=5*(pad1-pad2);C.sink=.37*land;C.cu-=6*land
           C.kf+=6*pad1;C.ku-=4*pad1;C.hp-=.081*land;C.curl=.71*arc(d,.5,.78,.86,1.27)
         }
         paint(C,v,X*(1-back),y1-(Y-fy)*back)
       }else paint(f,v,X*(1-back),pos-(Y-fy)*back);
     };
     if(d<.28&&open>.05)through(X,Y,open,a,0,show);
     else if(d>=.28)show();
     const paws=ease(since,.224,.414)*anchor;
     for(const sign of [-1,1]){
       const dx=sign*(seat?22:full?18:24);
       const dy=a*.355*sqrt(1-(dx/a)**2)-2;
       mitt(X+dx,Y+dy+.94*sin(4*since+sign),paws*(seat?.82:full?.71:.88),sign*.09);
     }
   }
   function mat(x,y,k=1){if(k>.01)Flow.item(g,'mat',x,y,()=>padMat(x,y,k),true)}
   function padMat(x,y,k=1){
     const width=43*k;
     if(k<.01)return;
     haze(x+3,y+6,51*k,.17);
     ellipse(x,y+3,width+1.1,11.4,dark?T.edge:'#6085D1');
     ellipse(x,y+3,width,10.6,'#5F8BDF');
     ellipse(x,y,width,10.8,'#A1CAFF');
     ellipse(x,y+1,width*.78,7.5,'#7FACF1');
   }
   function restMove(){
     if(id==='sit'){
       const s=u(.29,.83),f=mix(P.stand,home(t),s);
       f.ku-=6*w(.62,.77,.84,1.06);f.hp-=.066*w(.53,.72,.8,1.09);f.tk+=.26*w(.57,.86,.89,1.67);
       paint(f,{yaw:1.06+.51*s,eye:eye('alert','smile',u(.45,1.04)),lookYaw:.25*(1-s)});
       return;
     }
     if(id==='lick'){
       const f=home(t),raise=w(.21,.6,2.14,2.56),beat=sin(10.3*(t-.63))*raise;
       f.frr=lerp(f.frr,14,raise);f.frf=lerp(f.frf,81,raise);f.fru=lerp(f.fru,78+6*beat,raise);
       f.ku-=3*beat;f.hl=.14*raise+.034*beat;f.hp=-.09*raise-.082*beat;f.earR=.15*raise;
       f.mouth=(.61+.58*beat)*raise;f.cover=.87*raise;
       paint(f,{yaw:front-.16*raise,eye:eye('smile','lick',raise)});
       return;
     }
     if(id==='loaf'){
       const s=u(.46,1.24),f=mix(home(t),P.loaf,s);
       f.earL=.31*w(.25,.44,.57,.82);f.hp=-.11*w(.64,1.17,1.24,1.63);
       f.tk=-.21*sin(t*3);f.ty=.78;f.tw=.32;
       f.flf-=17*u(.69,1.4);f.frf-=22*u(.58,1.29);
       paint(f,{yaw:front-.45*s,eye:eye('smile','lick',u(.8,1.29))});
       return;
     }
     if(id==='stretch'){
       const q=t/1.11;
       const f=A.stretch.f(q).p;
       paint(f,{yaw:.49,lookYaw:.27,eye:eye('smile','lick',w(.06,.44,1.72,2.27))});
       return;
     }
     const wake=id==='wake';
     const pad=wake?1-u(1.52,2.16):u(.43,1.24);
     const b=wake?w(1.36,1.56,2.05,2.27):w(.19,.48,1.02,1.39);
     gate(-57,30,b,true,20);
     if(pad>0){
       const m=()=>mat(lerp(-102,0,pad),34);
       if(b>.02)through(-57,30,b,20,1,m);else m();
     }
     const nap=wake?1-u(.16,.78):u(1.26,2.41);
     const roll=wake?1-u(.25,1.1):u(.86,2.49);
     const up=wake?u(1.44,2.14):0;
     const slept=A.sleep.f(t).p,f=mix(mix(home(t),P.loaf,wake?1-u(.75,1.28):u(.79,1.49)),slept,nap);
     const pose=mix(f,P.stand,up);
     // 收拢后乘势理一理爪面，等坐垫滑到身下再伏低肩背。
     if(!wake){
       const tuck=w(.12,.37,.67,.95),beat=sin(17*t);
       pose.frf=lerp(pose.frf,78,tuck);pose.fru=lerp(pose.fru,79+5*beat,tuck);
       pose.frr=lerp(pose.frr,12,tuck);pose.cover=tuck;pose.mouth=(.51+.5*beat)*tuck;
       pose.hl=.136*tuck;pose.ku-=2.5*beat*tuck;
     }
     if(wake){
       pose.earR+=.44*w(.02,.13,.19,.46);pose.earL+=.27*w(.13,.27,.31,.57);
       pose.hl+=.17*w(.64,.87,1.19,1.41)-.07*w(1.44,1.61,1.67,1.96);
       pose.ku+=6*w(.79,1.18,1.37,1.68);
     }else{
       const nod=w(.31,.5,.56,.85)+.8*w(.92,1.21,1.26,1.48);
       pose.hp-=.13*nod;pose.ku-=8*nod;
       pose.earL+=.13*nod;
     }
     const eyes=wake?eye(eye('sleep','alert',u(.44,.72)),'smile',u(2.01,2.48)):
       eye(eye('smile','lick',w(.16,.51,.75,.96)),'sleep',u(.91,1.47));
     paint(pose,{yaw:lerp(front,.21,roll)-.61*up,lookYaw:.32*up,eye:eyes,shadow:.126-.08*pad},0,34-6*pad);
   }
   function fish(){
     g.save();g.rotate(-.18);
     for(const s of [-1,1]){
       g.save();g.translate(11,0);g.rotate(s*.55);
       rect(-.5,-3.6,10.5,7.2,3.6,'#FF945F');g.restore();
     }
     ellipse(-1,0,13.7,8.2,'#FFAC5F');
     ellipse(-2.4,2.9,9.9,4.6,'#FFD094');
     ellipse(-7.1,-1,1.6,1.6,T.hole);
     g.restore();
   }
   function brush(){
     g.save();g.rotate(.39);
     rect(-2.35,-9,4.7,34,2.35,'#F4AA43');rect(-2.4,-10,4.8,8,2.2,T.lap);
     rect(-3.9,-11,7.8,6,2,T.lapD);
     g.fillStyle=T.eye;g.beginPath();g.moveTo(-4,-10);g.bezierCurveTo(-9,-14,-1,-19,-3,-24);
     g.bezierCurveTo(7,-20,9,-11,3,-10);g.closePath();g.fill();g.restore();
   }
   function retrieve(){
     const forgotten=id==='lostBrush',dx=full?51:56;
     const gateSize=forgotten?w(.22,.61,1.93,2.31):w(.03,.38,2.06,2.48);
     const pickup=forgotten?w(.35,.75,1.59,2.18):w(.17,.47,1.86,2.24);
     const look=forgotten?w(.04,.19,1.74,2.17):w(.14,.31,1.67,2.14);
     const surprise=forgotten?w(.13,.26,.5,.88):w(.87,.97,1.46,1.7);
     const tap=forgotten?w(.88,1.07,1.24,1.61):w(1.13,1.23,1.27,1.48);
     const grab=forgotten?w(.74,1.07,1.14,1.64):w(.34,.84,1.56,1.89);
     const dip=forgotten?u(1.14,1.69):1-grab;
     const f=home(t);f.hl=-.13*look+.2*tap;f.earL+=.44*surprise;f.ku+=4*surprise;
     const ex=dx-8*grab,ey=47-45*grab;
     const pawY=forgotten?lerp(27,13,tap)+22*dip:lerp(33,10,grab);
     const v={yaw:front,eye:eye(eye(eye('smile','alert',look),'startle',surprise),'wink',w(2.09,2.28,2.46,2.74)),lookYaw:-.44*look,lookPitch:-.16*look+.1*grab,px:-look,py:-.71*look};
     f.flf=lerp(f.flf,89,pickup);f.flr=lerp(f.flr,-(ex-6)/S,pickup);f.flu=lerp(f.flu,clamp((47-pawY)/(.357),12,106),pickup);
     gate(dx,33,gateSize,false,26);
     const body=()=>{
       paint(f,v,0,(full?34:3.1)-3*surprise);
     };
     if(gateSize>.3&&full&&dip>.05){
       g.save();g.beginPath();g.moveTo(-130,-85);g.lineTo(130,-85);g.lineTo(130,33);
       g.ellipse(dx,33,26*gateSize,26*.355*gateSize,0,0,PI);
       g.lineTo(dx-26*gateSize,65);g.lineTo(-130,65);g.closePath();g.clip();body();g.restore();
     }
     else body();
     const prop=()=>{
       if(forgotten&&(t<1.81)){
         g.save();g.translate(ex-2,lerp(19,8,tap)+dip*51);
         g.rotate(-.84*(1-pickup)+.21*tap);brush();g.restore();
       }else if(!forgotten&&grab>.001){
         g.save();g.translate(ex,ey-4);g.rotate(-.44*tap+.13*sin(t*18)*grab);g.scale(1.07,1.07);fish();g.restore();
       }
       if(!full)mitt(lerp(26,ex-2,pickup),pawY,pickup,.38,0,false);
       else if(pickup>.6)mitt(ex-3,pawY,.67*ease(pickup,.6,.94),.38,0,false);
     };
     if(!forgotten||t>.8)through(dx,33,gateSize,26,0,prop);
     else prop();
   }
   g.save();g.lineCap=g.lineJoin='round';

   if(doorIds.has(id)||id==='tailGate')portals();
   else if(rest.has(id))restMove();
   else if(id==='selfPat')portalPaw(true);
   else if(egg.has(id))retrieve();
   else daily();
   g.restore();
   return info;
 }
 return {draw,bodyOnly};
})();
// ─────── office.js ───────
/* 以头像槽中心为原点，单位为 CSS 像素。镜头和电脑沿用原稿的平行投影。 */
const Office=(()=>{
 const {sin,cos,PI,max,min,abs}=Math,{POSE:P,THEME:T,EYES:E,CAM,ss,lerp:L,eyeMix}=Rig,SA=sin(CAM),CA=cos(CAM)
 const front=PI/2,toolIds=new Set(ToolArt.clips.map(c=>c[0]))
 const timings={
   focus:{"duration":3.25,"group":""},
   think:{"duration":2.95,"group":""},
   wonder:{"duration":2.5,"group":""},
   puzzled:{"duration":2.2,"group":""},
   tense:{"duration":2.6,"group":""},
   proud:{"duration":2.7,"group":""},
   joy:{"duration":2.6,"group":""},
   sad:{"duration":2.6,"group":""},
   plan:{"duration":3.2,"group":""},
   paint:{"duration":3.2,"group":""},
   search:{"duration":3.2,"group":""},
   read:{"duration":3.2,"group":""},
   edit:{"duration":3.2,"group":""},
   code:{"duration":3.2,"group":""},
   photo:{"duration":3.2,"group":""},
   video:{"duration":3.2,"group":""},
   audio:{"duration":3.2,"group":""},
   data:{"duration":3.2,"group":""},
   sort:{"duration":3.2,"group":""},
   save:{"duration":3.2,"group":""},
   dispatch:{"duration":3.2,"group":""},
   auto:{"duration":3.2,"group":""},
   inbox:{"duration":3.2,"group":""},
   solo:{"duration":3.35,"group":"parallel"},
   two:{"duration":3.6,"group":"parallel"},
   three:{"duration":4.14,"group":"parallel"},
   swipe:{"duration":2.69,"group":"parallel"},
   tailTap:{"duration":2.94,"group":"parallel"},
   minus:{"duration":2.41,"group":"parallel"},
   minus2:{"duration":2.4,"group":"parallel"},
   showTool:{"duration":3.7,"group":"parallel"},
   parallel:{"duration":10.6,"group":"parallel"},
   begin:{"duration":1.64,"group":""},
   sight:{"duration":1.6,"group":""},
   pull:{"duration":2.2,"group":""},
   lid:{"duration":1.9,"group":""},
   check:{"duration":2.36,"group":""},
   resume:{"duration":1.96,"group":""},
   short:{"duration":1.58,"group":""},
   existing:{"duration":2.73,"group":""},
   reviewText:{"duration":3.12,"group":""},
   revise:{"duration":2.75,"group":""},
   startWork:{"duration":4.3,"group":""},
   slide:{"duration":2.9,"group":""},
   straight:{"duration":2.7,"group":""},
   acclaim:{"duration":2.27,"group":""},
   shut:{"duration":2.6,"group":""},
   outcome:{"duration":5.45,"group":""},
   block:{"duration":2.1,"group":""},
   hook:{"duration":2.48,"group":""},
   follow:{"duration":4.6,"group":""},
   interrupt:{"duration":3.55,"group":""},
   late:{"duration":3.57,"group":""},
   empty:{"duration":2.86,"group":""},
   delegate:{"duration":3.82,"group":""},
   wait:{"duration":3.25,"group":""},
   waitSet:{"duration":3.24,"group":""},
   multiWait:{"duration":3.6,"group":""},
   answer:{"duration":2.21,"group":""},
   retry:{"duration":3.38,"group":""},
   retryOk:{"duration":2.54,"group":""},
   fail:{"duration":3.12,"group":""},
   cancel:{"duration":2.65,"group":""},
   earlyCancel:{"duration":2.08,"group":""},
   typeIn:{"duration":1.6,"group":""},
   typeHold:{"duration":2.2,"group":""},
   typeEnd:{"duration":1.85,"group":""},
   typeBusy:{"duration":2.7,"group":""},
   fileNear:{"duration":2.05,"group":""},
   fileMiss:{"duration":2.75,"group":""},
   fileCatch:{"duration":1.98,"group":""},
   fileHeld:{"duration":2.35,"group":""},
   fileOut:{"duration":1.94,"group":""},
   fileSend:{"duration":3.3,"group":""},
   fileMore:{"duration":3.1,"group":""},
   fileAway:{"duration":2.56,"group":""},
   hello:{"duration":1.72,"group":"daily"},
   wink:{"duration":1.85,"group":"daily"},
   wide:{"duration":2.52,"group":"daily"},
   peekSide:{"duration":3.1,"group":"daily"},
   notify:{"duration":1.92,"group":"daily"},
   hear:{"duration":2.5,"group":"daily"},
   doze:{"duration":3.6,"group":"daily"},
   tailWave:{"duration":2.8,"group":"daily"},
   tuck:{"duration":2.85,"group":"daily"},
   web:{"duration":3.15,"group":""},
   webOver:{"duration":3.4,"group":""},
   webOut:{"duration":2.68,"group":""},
   webOff:{"duration":3.33,"group":""},
   phoneHover:{"duration":2.65,"group":"phone"},
   phoneOut:{"duration":2.1,"group":"phone"},
   connect:{"duration":2.75,"group":"phone"},
   listen:{"duration":2.85,"group":"phone"},
   mute:{"duration":2.45,"group":"phone"},
   unmute:{"duration":2.4,"group":"phone"},
   talk:{"duration":3.2,"group":"phone"},
   hang:{"duration":2.56,"group":"phone"},
   backWork:{"duration":3.23,"group":"phone"},
   identity:{"duration":2.94,"group":"settings"},
   settingsHover:{"duration":2.94,"group":"settings"},
   settingsOut:{"duration":2.62,"group":"settings"},
   changeFull:{"duration":2.4,"group":"settings"},
   changeHead:{"duration":2.43,"group":"settings"},
 }
 const fill=(g,c)=>{g.fillStyle=c;g.fill()}
 function box(g,x,y,w,h,r,c){g.beginPath();g.roundRect(x,y,w,h,r);fill(g,c)}
 function oval(g,x,y,w,h,c){g.beginPath();g.ellipse(x,y,w,h,0,0,2*PI);fill(g,c)}
 function path(g,s,c){g.fillStyle=c;g.fill(new Path2D(s))}
 function grade(g,x,y,w,h,c,d){let q=g.createLinearGradient(x,y,w,h);q.addColorStop(0,c);q.addColorStop(1,d);return q}
 function portal(g,x,y,k,flat=false){if(k<.002)return;return Flow.item(g,'door'+flat,x,y,()=>portalArt(g,x,y,k,flat),true)}
function portalArt(g,x,y,k,flat=false){
   if(k<.002)return
   g.save();g.translate(x,y);g.scale(flat?k:k,flat?k:.26+.74*k)
   const a=flat?43:10,b=flat?10:26
   oval(g,0,0,a,b,grade(g,0,-b,0,b,'#81d5ff','#3575f2'))
   oval(g,0,0,a-2,b-2,T.hole)
   g.restore()
 }
 // 光从机盖后向上打开。薄片与扇面相交，左右两片各用一种内容。
 function display(g,k,side,t,dark,x=62,y=-9,tap=0,browser=false){if(k<.01)return;return Flow.item(g,'display'+side,side*x,y,()=>displayArt(g,k,side,t,dark,x,y,tap,browser),true)}
function displayArt(g,k,side,t,dark,x=62,y=-9,tap=0,browser=false){
   if(k<.01)return
   g.save()
   const s=side>0?1:-1,px=s*x,py=y+15*(1-k)
   const w=browser?68:43,h=browser?44:31
   const angle=-s*(browser?.072:.205),f=k*(1-.08*tap)
   const col=s>0?'65,151,255':'32,188,166'
   g.globalAlpha*=k
   g.beginPath();g.moveTo(s*16,27);g.lineTo(px-w*f/2,py+(h-w*angle)*f/2);g.lineTo(px+w*f/2,py+(h+w*angle)*f/2);g.closePath()
   fill(g,grade(g,s*16,27,px,py,'rgba('+col+',0)','rgba('+col+','+(dark?.24:.18)+')'))
   g.translate(px,py-3*tap);g.transform(f,f*angle,0,f,0,0);g.translate(-w/2,-h/2)
   const blue=s>0,top=blue?'#92d8ff':'#72e1cb',bottom=blue?'#5183ff':'#1db7ac'
   g.globalAlpha*=dark?.8:.94
   box(g,0,0,w,h,4,grade(g,2,0,w-6,h,top,bottom))
   g.globalAlpha*=.88;box(g,1,.7,w-2,h-1.9,3.5,grade(g,1,1,w,h,dark?'#194276':'#eafaff',dark?(blue?'#28599f':'#0c7d7c'):(blue?'#aedbff':'#9deddd')))
   const ink=dark?'#aeeaff':'#3578d6'
   g.beginPath();g.roundRect(2,2,w-4,h-4,3);g.clip()
   if(browser){
     for(let i=0;i<3;i++)oval(g,6+i*4,5,1.1,1.1,ink)
     box(g,5,9,w-10,23,2,dark?'#5682b3':'#95cdf0')
     oval(g,47,16,4.6,4.6,'#fff1ad')
     path(g,'M5 28Q18 6 39 27L58 31H5Z','#6895db')
     path(g,'M8 32Q24 29 43 22Q56 17 63 24V32Z','#346abd')
     box(g,6,36,26,2,1,ink);box(g,48,35,14,4,2,bottom)
   }else if(blue){
     box(g,5,5,13,2.35,1,ink);box(g,34,5,4,2,1,ink)
     for(let i=0;i<6;i++){let a=(7+10*(.5+.5*sin(i*1.26-t*2.25)))*(.72+.28*ss((k-.5)*2));box(g,6+i*5.4,26-a,3.25,a,1.6,i===4?'#fff':ink)}
   }else{
     for(let n=0;n<3;n++){
       const y=7+n*8;oval(g,7,y,1.9,1.9,dark?'#8df6dd':'#128673')
       box(g,12,y-1.3,14+(n===1?10:5)+2*sin(t*3+n),2.6,1.3,dark?'#aef6f1':'#26a491')
     }
   }
   g.restore()
 }
 function phones(g,x,y,size,k,color,wave,t){if(k<.002)return;return Flow.item(g,'phone',x,y,()=>phonesArt(g,x,y,size,k,color,wave,t))}
function phonesArt(g,x,y,size,k,color,wave,t){
   if(k<.01)return
   g.save();g.translate(x,y-18*(1-k));g.globalAlpha*=k;g.scale(size,size)
   for(let s of [-1,1]){
     g.save();g.scale(s,1)
     box(g,53,-15,18,46,9,'#4e5c78')
     box(g,59,-16,18,43,9,'#aebacd')
     box(g,64,-14,12,38,6,'#ecf0f5')
     g.restore()
   }
   g.beginPath();g.moveTo(67,12);g.quadraticCurveTo(66,35,30,33);g.strokeStyle='#b4bfce';g.lineWidth=4.8;g.stroke()
   box(g,19,27,21,11,5.5,'#5c6880');oval(g,25,32.5,4,4,color)
   oval(g,68,5,4.8,4.8,color)
   if(wave)for(let i=0;i<5;i++){let h=6+wave*(9+8*sin(t*14-i*2));box(g,84+i*7,4-h/2,4.5,h,2.25,color)}
   g.restore()
 }
 function paper(g,x,y,k,angle=0,kind='draft',t=0){if(k<.002)return;return Flow.item(g,'sheet'+kind,x,y,()=>paperArt(g,x,y,k,angle,kind,t))}
function paperArt(g,x,y,k,angle=0,kind='draft',t=0){
   if(k<.02)return
   g.save();g.translate(x,y);g.rotate(angle);g.scale(k,k)
   if(kind==='file'){
     box(g,-12,-14,24,30,4,'#395fc3');box(g,-12,-15,24,29,4,grade(g,0,-15,0,15,'#83befa','#5278dd'))
     path(g,'M3 -15L12 -6H6Q3 -6 3 -9Z','#d9efff')
     box(g,-7,0,13,2,1,'#fff');box(g,-7,5,9,2,1,'#b8d9ff')
   }else{
     box(g,-21,-13,42,29,5,'#b1c2da');box(g,-21,-14,42,28.4,5,grade(g,-4,-14,2,13,'#f2f7ff','#dbe7fb'))
     if(kind==='ask'||kind==='set'){
       box(g,-15,-8,26,2.7,1.35,'#7690b7');box(g,-15,-3,17,2,1,'#abc1dc')
       if(kind==='ask'){box(g,-15,4,12,5,2.5,'#6b9ee4');box(g,0,4,14,5,2.5,'#3a80f1')}
       else{box(g,-15,4,30,4,2,'#a4c3f3');oval(g,6,6,4,4,T.eye)}
     }else{
       if(kind==='id'){oval(g,-10,0,7,7,T.body);oval(g,-12,0,.98,1.65,T.tint);oval(g,-8,0,.98,1.65,T.tint)}
       else{
         box(g,-16,-9,12,12,2,'#92ccfe');oval(g,-8,-6,1.6,1.6,'#fff')
         path(g,'M-16 1L-12 -4L-9 -1L-8 -2L-4 2V3H-16Z','#457dd8')
       }
       box(g,0,-7,15,2.8,1.4,'#6788bc');box(g,0,-1,11,2,1,'#9fb6d5');box(g,-15,7,28,1.9,1,'#91aace')
     }
   }
   g.restore()
 }
 function draw(g,id,t,opt){
   const {dark}=opt,rule=timings[id],is=(...ids)=>ids.includes(id)
   const u=(a,b)=>ss((t-a)/(b-a)),w=(a,b,c,d)=>u(a,b)*(1-u(c,d)),pulse=(a,b,c)=>w(a,b,b,c)
   const tool=toolIds.has(id),browser=id.startsWith('web'),single=rule.group==='parallel'
   const daily=rule.group==='daily',setting=rule.group==='settings',phone=rule.group==='phone'
   const full=is('tailWave','tuck')?1:id==='changeFull'?u(.22,1.18):id==='changeHead'?1-u(.3,1.32):+opt.full
   const mt={...T,edge:dark?'#fff':'transparent'},scale=L(.52,.4,full),blink=pulse(1.61,1.7,1.84)
   const palm=(x,y,v=1,r=0,pad=0)=>{if(v<.025)return;g.save();g.globalAlpha*=min(1,v*3);Rig.mitt(g,mt,x,y,L(.476,.338,full)*v,r,pad);g.restore()}
   let laptop=1,open=1,move=1,door=0,near=0,focus=1,light=0,kind='focus',fx=.53,fy=.45,turn=.362,tilt=.036,pitch=-.089,up=0,dx=0,close=0,earL=0,earR=0
   let left,right,ear=.0,sq=0,look=0,tail=0,wave=0,gear=0,bandColor='#388dfa',gaze=0
   let sheet=null,slides=0,knob=0,project=0,second=0,screen=0,tailHit=0,floor=0,pop=0,key=1,tools=0,action=id,clock=t
   const tap=(side,x,y,v=1,r=0,pad=0)=>{if(v>.018){if(side<0)left={x,y,v,r,pad};else right={x,y,v,r,pad}}}
   const still=()=>{laptop=key=focus=turn=tilt=fx=fy=pitch=0;kind='smile'}
   const enter=q=>{const s=(a,b)=>ss((q-a)/(b-a)),on=s(.12,.39)
     move=s(.46,1.34);open=s(1.26,1.93);laptop=move;focus=s(.54,1.33)
     door=on*(1-s(1.36,1.74));near=s(.09,.29)*(1-s(1.1,1.56))
     key=s(1.88,2.16);kind=q<1.14?'curious':'focus'
     fx=.55+.48*near;fy=.58-.49*near;earL=.44*(1-s(.06,.32))
     tilt=.03+.095*near;turn=.31+.36*near;pitch=-.09+.14*near;dx=7*near-6*sin(PI*move)
     up=-3*near+2.1*s(1.38,1.72)*(1-s(1.84,2.22));tail=.7*s(1.8,2.26)*(1-s(2.23,2.65))
   }
   const leave=q=>{
     const s=(a,b)=>ss((q-a)/(b-a))
     open=1-s(.12,.78);move=1-s(.84,1.57);laptop=move;focus=1-s(.98,1.81)
     door=s(.46,.86)*(1-s(1.61,1.98));near=s(.24,.62)*(1-s(1.55,1.86));key=0
     turn=.35*focus+.21*near;dx=6*near;fy=.5*focus;up=3*s(.24,.64)*(1-s(.89,1.37));pitch=-.12*focus;tilt=-.07*focus
   }
   if(daily||setting||phone||is('begin','sight','short','typeIn','typeEnd','typeHold','fileNear','fileMiss','fileCatch','fileHeld','fileOut','shy'))still()
   const react=w(.08,.33,rule.duration-.51,rule.duration-.14)
   if(daily){
     if(id==='hello'){let n=pulse(.11,.27,.69);fy=.25*n;up=6*n-3*pulse(.55,.84,1.5);pitch=-.23*n;tilt=.13*react;kind=eyeMix(E.alert,E.wink,u(.486,.636))}
     if(id==='wink'){kind='wink';tilt=-.16*react;up=-2*react;earR=.36*pulse(.25,.33,.6)}
     if(id==='wide'){kind='excite';pitch=.11*react;up=-3*react;ear=-.2*react}
     if(id==='peekSide'){fx=-.8*w(.09,.25,1.21,1.5)+.94*w(1.31,1.6,2.36,2.72);turn=.46*fx;tilt=.08*fx;kind='alert'}
     if(id==='notify'){kind='startle';earL=.66*pulse(.03,.18,.62);turn=-.39*react;fy=-.85*react;up=-4*react;pitch=.19*react;earR=-.27*react}
     if(id==='hear'){kind='alert';turn=.19*react;tilt=.21*react;earL=.42*react;up=4*pulse(.82,1,1.25)}
     if(id==='doze'){kind='sleep';up=4*react+3*pulse(1.2,1.54,2);pitch=-.19*react;ear=.34*react;tilt=-.13*react}
     if(id==='tailWave'){tail=1.27*sin(4.1*t)*react;kind='alert';tilt=.048*tail}
     if(id==='tuck'){tail=-.64*react;tilt=-.17*react;ear=.21*react}
   }
   if(phone||id==='webOff'){
     const put=u(.14,.61),off=1-u(.22,.74),end=is('hang','backWork')?1-u(.7,1.16):1
     gear=id==='phoneHover'?put:id==='phoneOut'?off:id==='webOff'?w(.51,.98,2.04,2.42):end
     let nod=pulse(.54,.77,1.06)+.71*pulse(1.56,1.79,2.14)
     tilt=.13*gear;up=-3*gear+3*nod;turn=-.07*gear;kind='alert';earR=.36*pulse(.09,.22,.42)
     if(id==='connect'){kind='curious';fy=-.62;bandColor=t%1>.6?'#ed9d21':'#ffcf4b'}
     if(id==='talk'){wave=react;bandColor='#30dc91';up+=1.21*sin(9*t);tilt=.032*sin(4*t)}
     if(id==='mute'||id==='unmute'){const mute=id==='mute'?u(.29,.6):1-u(.45,.75);bandColor=mute>.5?'#ff595a':T.eye
       kind=mute>.55?'lick':'alert';tap(1,23,15,1.07*w(.13,.41,.67,.98),.13);up=4*mute}
     if(is('hang','phoneOut','backWork')&&t>.41)kind='smile'
     if(id==='backWork'){focus=laptop=open=u(1.15,1.76);key=u(1.79,2.11);kind=t>1.37?'focus':kind;turn+=focus*.33;fy=.52*focus;pitch=-.1*focus}
   }
   if(id==='identity'){let v=w(.08,.62,2.13,2.66);sheet=[1,45-13*v,v,-.08*v,'id'];kind=t>1.27?'wink':'alert';turn=.11*v;up=-4*v;tilt=-.09*v;tap(-1,-21,36,v,-.18);tap(1,23,35,v,.18)}
   const closeBy=full===1&&Seat.active()
   if(id==='settingsHover'||id==='settingsOut'){
     slides=id==='settingsHover'?u(.09,.42):1-u(.24,.73)
     knob=id==='settingsHover'?u(.7,1.23)-.36*u(1.92,2.24):.64
     turn=.47*slides;tilt=.09*slides;dx=(closeBy?4:-8)*slides;kind='focus';fy=.14
     if(closeBy){
       const row=id==='settingsOut'?1:u(1.29,1.66)
       tap(1,19+18*(knob+(1-2*knob)*row),2+9*row,slides,.17)
     }else tap(1,30+25*knob,1+12*u(1.29,1.66),slides,.17)
   }
   if(id==='begin'){kind='alert';earL=.7*pulse(.02,.17,.67);earR=.24*pulse(.14,.29,.53);up=-4*react;turn=-.25*react;fy=.52*react;tilt=.07*react}
   if(id==='sight'){kind='curious';door=u(.19,.56);turn=.6*u(.22,.43);tilt=.17*react;fy=.4;dx=7*react}
   if(is('startWork','pull','lid','fileSend','earlyCancel')){
     enter(id==='pull'?t*.71+.16:id==='lid'?.65*t+1.12:id==='fileSend'?max(0,t-.56):id==='earlyCancel'?1.18-abs(t-1):t-.27)
     if(id==='startWork')earL+=.43*pulse(.02,.16,.32)
   }
   if(id==='short'){let p=pulse(.3,.58,.88);kind=t<.63?'alert':'smile';pitch=-.23*p;up=6*p;earR=.43*react;tap(1,32,14,react,.26,1)}
   if(is('typeIn','typeHold','typeEnd','typeBusy')){
     let v=id==='typeIn'?u(.1,.29):id==='typeEnd'?1-u(.51,.94):id==='typeBusy'?w(.55,.76,1.86,2.36):1
     earL=v*(.38+.31*pulse(.11,.21,.39));earR=-.13*v;tilt-=.07*v
     if(id!=='typeBusy'){fx=-.62*v;fy=.74*v;turn=-.31*v;kind='alert';pitch=-.12*v;up=v*1.41}
     else{fx-=.27*v;turn-=.14*v}
     if(id==='typeHold'){earL+=.12*sin(t*7);fx+=.2*sin(4*t);close+=.62*blink}
   }
   if(id.startsWith('file')){
     const more=is('fileMore','fileAway'),missed=id==='fileMiss',caught=is('fileCatch','fileHeld','fileOut','fileMore','fileSend')
     const q=id==='fileHeld'||id==='fileOut'||id==='fileSend'?1:u(.06,.53),take=id==='fileMore'?u(.8,1.18):id==='fileCatch'?u(.45,.86):q
     const down=missed?1-u(.68,1.13):id==='fileAway'?1-u(.9,1.45):id==='fileMore'?1-u(1.82,2.46):id==='fileSend'?1-u(.17,.62):id==='fileOut'?1-u(.18,.65):1
     const hand=q*down,swipe=missed?w(.79,1.22,1.98,2.37):0,stroke=pulse(1.09,1.36,1.66)+pulse(1.6,1.85,2.14)
     const waiting=id==='fileHeld',h=caught?take*down:0
     if(more)key=1-.32*hand
     if(!more&&!is('fileSend'))key=0
     if(hand>.05||swipe){kind=swipe?'lick':h>.9?'smile':'alert';fx=-.92;fy=.24;turn=L(turn,-.41,hand);tilt=-.09*hand-.2*swipe;dx-=5*hand;up+=7*(hand-h*.9);earR+=.32*hand}
     if(waiting){up=1.27*sin(t*2.7);close+=blink;turn=-.16;tilt=-.03}
     sq=.07*(hand-h*.78)
     const x=more?(closeBy?-35:-51):L(full===1&&Seat.active()?-31:-52,-15,take),y=more?14:L(2,31,take)
     if(caught)sheet=[x-18*(1-down),y+11*(1-down),h,.22*(1-take)-.08,'file']
     tap(-1,L(L(-31,caught?x-12:-48,hand),-13-9*stroke,swipe),L(caught?y+6:13,16-24*stroke,swipe),max(hand,swipe),-.25+.37*stroke,caught?0:hand)
     if(!more)tap(1,L(4,x+12,h),y+6,h,.19)
   }
   if(is('check','resume','existing','solo','focus','reviewText','think')){
     const scan=is('focus','solo')?w(1.21,1.34,1.44,1.61):id==='resume'?1-u(.52,.87):id==='existing'?w(.63,.81,1.04,1.26):w(.26,.58,1.67,2.13)
     key=1-scan;turn+=.09*sin(4*t)*scan;fx+=.32*sin(t*5);up+=scan*2;pitch-=.035*scan
     if(id==='solo'){earL=.32*pulse(1.55,1.73,2.12);turn-=.26*w(1.53,1.77,2.13,2.36);tail=react*.5}
     if(id==='existing'){pitch-=.1*pulse(.31,.43,.76);close=blink;tilt=.071}
     if(id==='resume'){tilt=-.16*scan;pitch+=.18*scan;kind=t<.51?'alert':'focus'}
     if(is('think','reviewText')){
       let th=w(.25,.67,2.16,2.68)
       turn-=.64*th;fy-=1.42*th;fx-=1.38*th;pitch+=.28*th;tilt-=.18*th;key=1-th
       kind=eyeMix(E.focus,E.curious,th);earL=.38*th;up-=4*th;dx-=4*th
       if(id==='reviewText'){fx+=.76*th*sin(t*4);turn+=.26*th*sin(t*4);up+=3*th;tilt+=.12*th}
       tap(-1,-17-6*th,26-11*th,th,-.25)
     }
   }
   if(tool||is('showTool','delegate')){
     action=tool?id:id==='showTool'?'plan':'dispatch';clock=id==='showTool'?max(0,t-1.01):id==='delegate'?t*1.3:t
     tools=ss(clock/.33)*(1-ss((clock-2.78)/.43))
     if(id==='delegate'&&t>2.25)leave(t-2.2)
     turn=L(turn,-.395,tools);kind=tools>.24?(action==='plan'&&clock>1.17?'smile':'curious'):'focus'
     key*=1-tools;fx-=1.45*tools;fy-=.59*tools;tilt-=.13*tools;pitch+=.13*tools
     dx+=7*tools;up-=1.6*tools;earR=.28*tools
     tap(-1,-45-(full?0:3),13+1.65*sin(clock*4),tools,-.28)
   }
   if(is('wait','waitSet','multiWait','answer','wonder')){
     let v=id==='answer'?1-u(.31,.82):u(.09,.47),touch=pulse(.42,.73,1.08),tapOnce=pulse(.82,.94,1.19)
     if(id==='multiWait'){project=1;v*=1-w(1.19,1.62,2.43,2.74);key=1-v}else key=1-v
     let show=id==='answer'?1-u(.15,.51):u(.02,.32)
     if(id==='answer')touch=tapOnce=0
     sheet=[-62+11*show,25+4*tapOnce,show,-.08+.12*tapOnce,id==='waitSet'?'set':'ask']
     if(id==='wonder'){v=react;tilt-=.15*react;fx-=.45*v}
     const above=id==='wonder'?0:u(1.06,1.4)
     kind=v>.27?above>.65?'ask':'curious':'focus';tilt-=.14*v;turn-=v*(.74-.36*above);pitch+=v*(.05+.16*above);up-=5*v
     fx-=1.32*v;fy-=1.13*v*above
     tap(-1,-32-11*touch,19-5*touch+5*tapOnce,v,-.2)
   }
   if(is('puzzled','tense','retry','retryOk','fail','sad')){
     const tone=id==='retry'?u(1.14,1.74):id==='retryOk'?1-u(.41,1.04):id==='tense'?react:0
     const sad=id==='fail'||id==='sad',head=id==='retryOk'?1-u(.58,.94):sad?u(.15,.63):u(.11,.39)
     if(id==='fail')leave(t-.78)
     kind=sad?'down':tone>.4?'nervous':head>.31?'confuse':'focus'
     key=1-head;turn-=head*.32;tilt+=head*(sad?.14:-.29+.22*tone);earL=.31*head+.18*tone*sin(t*30);earR=-.1*head+.16*tone*sin(t*30-1)
     if(sad){up+=6*head;ear=.74*head;pitch-=.15*head;close+=head*.27;dx-=2*head}
     else{up-=3*head;fy-=.51*head;pitch+=.14*head}
   }
   if(is('cancel','empty','shut','joy','outcome','late')){
     const q=id==='outcome'?t-3.05:id==='late'?t-1.41:id==='empty'?t-.62:id==='cancel'?t*1.26:t
     leave(q)
     if(is('joy','outcome','late')){kind='smile';tilt-=.08*focus;up-=2.35*focus}
     if(id==='empty'){key=1-u(.02,.26);kind=t<1.93?'focus':'alert';fx-=.61*react;close=.81*pulse(.39,.5,.68)}
     if(id==='cancel'){kind='alert';up-=1.45*react;turn-=.32*react;earR=.38*react}
     if(id==='shut'){kind=t<.84?'focus':'smile';tilt=.07*react}
   }
   if(is('slide','straight','proud','acclaim','outcome','late','interrupt','revise')){
     let q=id==='straight'?t+.69:id==='acclaim'?t+1.14:id==='proud'?t+.35:id==='late'?(t-.5)*2.03:id==='interrupt'?t+.59:t
     const take=id==='revise'||id==='interrupt'&&t>.91
     const v=a=>ss((q-a)/.42),a=v(.21)*(1-v(is('slide','proud','acclaim')?3.65:2.45))
     const beat=(at)=>ss((q-at)/.12)*(1-ss((q-at-.15)/.23))
     const pat1=beat(1.02),pat2=beat(1.39),pride=v(1.55)*(1-v(2.61)),reveal=v(.69)
     if(!take){
       const returnDesk=id==='outcome'?v(2.38):id==='late'?v(2.68):0
       const appear=1-v(-.1)
       if(returnDesk>0){
         leave(id==='late'?t-1.74:t-3.05);laptop*=returnDesk;focus*=returnDesk
       }else{laptop=appear;open=1-v(-.13);focus=1-v(.21);key=0}
       if(is('proud','acclaim','straight','slide')&&q>2.41)key=0
       floor=full*v(-.1)*(1-v(2.58));pop=full*13*beat(.26);if(!returnDesk)door=(1-full)*v(-.1)*(1-v(.91))
       kind=pride>.29||q>2.18?'smile':q>.75?'focus':'curious'
       tilt=L(.11*(1-reveal)-.14*pride,tilt,returnDesk);turn=L(.41*(1-reveal),turn,returnDesk);fx=turn;fy=L(.46-.86*pride,fy,returnDesk);up=L(-5*a-4*pride+2*(pat1+pat2),up,returnDesk);pitch=L(.15*pride-.084*(1-pride),pitch,returnDesk)
       let x=47*door+4*(1-ss((q-1.01)/.18))-1.71*pat1+1.05*pat2,y=31-4*pride+1.74*pat2
       sheet=[x,y,1.07*a,.13*(1-ss((q-1.03)/.25))-.05*(1-ss((q-1.4)/.19)),'draft']
       tap(-1,x-25+5*pat1,y+4-6*pat1,a,-.21);tap(1,x+25-5*pat2,y+4-6*pat2,a,.21)
       if(id==='acclaim'){tilt-=.08*pride;close=pulse(.64,.76,.97);earL=.23*pride}
     }
     if(take){
       let s=id==='interrupt'?t-.91:t,q=ss((s-.2)/.86),v=(id==='interrupt'?1:ss(s/.17))*(1-ss((s-.67)/.68))
       if(id==='interrupt'){enter(s+.21);door*=.88}
       const x=id==='interrupt'?-38*q:-62+48*q
       sheet=[x,32-6*sin(PI*q),v,.17-.39*q,'draft']
       tap(-1,x-17,36-8*sin(PI*q),v,-.17)
       turn-=.68*v;fx-=1.21*v;fy=.62;key*=1-v;kind=v>.3?'alert':'focus'
     }
   }
   if(is('block','hook','follow')){
     const q=id==='follow'?t-1.73:id==='hook'?t+.42:t*.68
     if(q<0)leave(q+1.76)
     else{
       const s=(a,b)=>ss((q-a)/(b-a)),brace=s(.04,.28)*(1-s(1.11,1.45)),hook=s(.37,.68)*(1-s(1.29,1.61))
       move=s(.65,1.57);open=s(1.4,1.98);laptop=move;focus=s(.44,1.47)
       door=(.7-.55*s(-.13,.16)+.85*s(.14,.48))*(1-s(1.36,1.78))
       tilt=.13*brace;turn=.36+.27*brace;key=s(1.87,2.17);kind=eyeMix(eyeMix(E.startle,E.curious,s(.32,.46)),E.focus,s(1.46,1.62));dx=11*brace-5*sin(PI*move);up=3*hook-3*brace
       tap(1,closeBy?37:51,25-17*door,brace,.62);tap(-1,L(closeBy?36:50,-6,move),23-5*sin(PI*move),hook,-.3)
       earR=.23*brace
     }
   }
   if(single){
     project=is('two','tailTap')?u(.53,1.14):is('three','swipe','minus')?1:is('minus2','showTool')?1-u(.63,1.26):id==='parallel'?w(1.73,2.34,7,7.61):0
     second=id==='three'?u(.88,1.53):id==='minus'?1-u(.57,1.27):id==='parallel'?w(3.17,3.82,5.18,5.83):0
     if(id==='parallel'){if(t<1.77)enter(t*1.21);if(t>8.66)leave(t-8.66)}
     let turnR=id==='two'?w(.25,.6,1.42,1.98):id==='swipe'?w(.17,.55,1.66,2.13):id==='minus2'?w(.07,.34,.92,1.32):id==='parallel'?w(1.46,1.89,2.37,2.75):0
     let turnL=id==='three'?w(.46,.81,1.91,2.43):id==='minus'?w(.04,.31,.85,1.43):id==='parallel'?w(2.91,3.46,4.36,4.98):0
     tailHit=id==='tailTap'?w(.17,.68,1.21,1.84):id==='parallel'?w(6.38,6.91,7.22,7.86):0
     let s=turnR-turnL+.72*tailHit,raise=max(turnR,turnL),stroke=id==='swipe'?u(.69,1.39):id==='parallel'?u(1.75,2.32)-u(2.71,3.13)+u(3.46,4.06):u(.74,1.37)
     fx+=s*.79;turn+=s*(s<0?.84:.28);pitch+=abs(s)*.19;fy-=abs(s)*1.3;key*=1-max(raise,tailHit)
     tilt+=s*.12;up-=3*abs(s)
     if(raise>.01){
       const side=s>0?1:-1
       dx+=side*full*raise*8
       tap(side,side*(L(42,closeBy?26:37,full)+L(18,closeBy?7:14,full)*stroke),17-L(23,13,full)*raise-L(9,6,full)*stroke,raise,.16*s)
     }
   }
   if(browser){screen=id==='webOff'?1-gear:id==='web'?u(.06,.69):1;turn+=.11*screen;fx+=.31;fy-=.79*screen;pitch+=.16*screen}
   const handling=closeBy
   const gx=handling?39:59,gy=23,deskX=L(handling?37:66,L(-11.1,-15,full)-14*screen,move),deskY=L(25,29,move)-4*sin(PI*move)
   if(near>.02)tap(1,min(handling?36:55,deskX+14),deskY-6-15*open,near,.25)
   const atDesk=full===1&&is('think','puzzled','begin','sight','startWork','pull','lid','solo','reviewText','existing','block','hook')
   if(!atDesk)portal(g,gx,gy,door)
   portal(g,0,41,floor,true)
   const yaw=front-.88*focus,seat=full*.4,k=L(.533,.4,full)
   const xa=dx-L(8,15,full)*focus-15*screen,ya=3-11*focus+up+pop
   const headX=xa,headY=ya
   if(floor>.01){g.save();g.beginPath();g.moveTo(-142,-86);g.lineTo(143,-86);g.lineTo(143,41);g.ellipse(0,41,42,8,0,0,PI);g.lineTo(-142,41);g.clip()}
   const beat=(i)=>max(0,sin((t*(3.6-.19*(id==='solo'))+i*.5)*PI*2))*6.4*key
   let f={...P.sit,hl:tilt,ear,earL,earR,ku:118-7*focus+up*-.38,sq,tp:3.49-.14*focus,ty:.89-.51*focus,tw:.27,tk:.085*sin(t*3.6)+tail}
   const eyeKind=typeof kind==='object'?kind:kind==='nervous'?{...E.focus,t0:-17,t1:17,h0:29,h1:29}:kind==='down'?{...E.alert,t0:22,t1:-22,h0:19,h1:19}:E[kind]
   const view={yaw:front-turn,lookPitch:pitch,px:fx,py:-fy,lid:1-min(.98,close+.97*(id==='existing'?pulse(.056,.122,.19):0)),eye:eyeKind,scale,shadow:0,edge:dark?L(2.65,3,full):0,dpr:2}
   if(full===1&&is('typeIn','typeHold','typeEnd','hello','wink','wide','peekSide','notify','hear','doze')){
     return Still.draw(g,id,t,f,view,dx,up)
   }
   if(atDesk){
     // 取物、撑门两段从各自的原稿秒点进入，掀盖与拉取共享同一套接触点。
     const fetch=is('startWork','pull','lid'),brace=is('block','hook')
     const q=id==='pull'?t*.71+.16:id==='lid'?.65*t+1.12:id==='startWork'?t-.27:id==='hook'?t+.42:t*.68
     const a=(b,c)=>ss((q-b)/(c-b)),wave=(b,c,d,e)=>a(b,c)*(1-a(d,e)),stop=(b,c,d)=>wave(b,c,c,d)
     const desk=fetch||brace,shift=brace?.23:0
     const reach=fetch?wave(.07,.43,.57,1.21):brace?wave(.025,.29,.76,1.41):0
     const pull=desk?sin(PI*move):0
     const intent=id==='sight'?u(.22,.43):id==='begin'?react:0
     const examine=is('think','reviewText')?w(.25,.67,2.16,2.68):0
     const unsure=id==='puzzled'?u(.11,.39):0
     const settle=desk?a(.59+shift,1.35+shift):focus
     const bodyTurn=desk?.45*reach+.73*settle+.19*pull:.73*focus+.158*(id==='sight'?intent:0)
     const yr=front-bodyTurn,yrDesk=deskModel.bodyYaw,cy=cos(yr),sy=sin(yr)
     const z=L(.46,.445,settle)
     const lift=desk?stop(.59+shift,.86+shift,1.34+shift):0
     const x=-14*settle+3.35*reach,y=36-5*settle-1.84*lift
     const arch=desk?stop(1.17+shift,1.39+shift,1.66+shift):0
     const strain=id==='begin'?pulse(.08,.26,.58):0
     const tip=id==='sight'?intent:0
     const bend=examine+.57*unsure
     const stroke=beat(0)+beat(1)
     const pose={...f,tl:L(1.35,1.036,settle),
       cf:12+5*settle+22*reach-6*bend+4.7*tip,cu:66-4*settle-6*reach+3*bend-3*arch+1.8*strain-.103*stroke,
       kf:24+settle-6*bend+12*reach+8*tip-5*pull,
       ku:118-settle-(up*.89+1.84*reach+.31*arch)/CA/z}
     const V={...view,yaw:yr,lookYaw:bodyTurn-turn,scale:z,shadow:.133,
       edge:dark?2.83:0,
       tail:Array.from({length:18},(_,j)=>{
         const f=j/17,delay=.24*f
         const transit=desk?ss((q-shift-.68-delay)/.81):settle
         const arc=ss((f-.26)/.74)
         const release=desk?.3*sin(PI*transit):0
         const tick=id==='solo'?.26*w(1.7,1.96,2.15,2.59):id==='sight'?.27*u(.46,.95):id==='begin'?.19*w(.2,.47,.88,1.6):0
         const swish=release+.27*tail+tick+.26*bend+.04*sin(t*2.4-f*1.13)*key
         const [e,ang]=Still.base(j)
         return [L(e,3.67-.46*f,transit)-arc*swish,L(ang,.43+f*2.81,transit)-f*(.38*release+.22*bend+.44*reach+.29*pull),0]
       })}
     const ssX=sin(yrDesk),ccX=cos(yrDesk)
     // 先支撑再换重心。后脚离地时才改变落点，头与耳朵保留原来的动画。
     for(const side of [-1,1]){
       const name=side>0?'br':'bl',r=34*side
       const p=desk?a(.62+shift+.078*side,1.4+shift+.078*side):settle
       const dx=(L(-.46*r,-14+.445*(6*ccX-r*ssX),p)-x)/z
       const dz=(L(.46*6,.445*(6*ssX+r*ccX),p))/z
       pose[name+'f']=cy*dx+sy*dz;pose[name+'r']=cy*dz-sy*dx
       pose[name+'u']=12+5.18*sin(PI*p)
     }
     const grounded=Seat.active()
     const GX=grounded?(id==='sight'?61:37):48,GY=grounded?23:21,sc=.445
     const X=L(grounded?24:56,-14,move),Y=L(grounded?21:23,31,move)-(grounded?2.6:4.2)*pull,K=grounded?ss(min(1,laptop*2.35)):min(1,laptop*2.35)
     const at=(forward,height,r)=>{
       const d=66+(forward-66)*K
       return [X+sc*(d*ccX-r*K*ssX),Y+sc*((d*ssX+r*K*ccX)*SA-height*K*CA)]
     }
     const paw=(name,target,weight,d=52)=>{
       const h=(target[0]-x)/z,v=(target[1]-y)/z
       pose[name+'f']=L(pose[name+'f'],h*cy+d*sy-4,weight)
       pose[name+'u']=L(pose[name+'u'],(d*SA-v)/CA,weight)
       pose[name+'r']=L(pose[name+'r'],d*cy-h*sy,weight)
     }
     const hx=x+z*cy*pose.kf,hy=y+z*(sy*pose.kf*SA-CA*pose.ku)
     for(const side of [-1,1]){
       const n=side<0?'fr':'fl',near=side<0
       const down=desk?a(1.31+shift,1.77+shift):focus
       const power=beat(near?0:1)*2.32
       pose[n+'f']=L(26,near?54:56,down)
       pose[n+'u']=L(12,14.46+power,down)
       pose[n+'r']=-side*L(13,near?34:17,down)
       if(tip&&side>0)pose[n+'u']+=4.2*pulse(.4,.68,1.0)
       if(strain)pose[n+'u']+=1.1*strain
     }
     if(examine){
       const cheek=[hx-12.8,hy+24.6]
       paw('fr',cheek,examine,45)
     }
     let palmR,palmL
     if(desk){
       const hinge=ss(open/.22),lip=at(37+5*hinge,13+21*hinge,18+47*hinge)
       const arc=(fetch?a(.07,.42):a(.37,.68))*(1-ss((open-.15)/.24))
       const hold=brace?wave(.04,.28,1.11,1.45):0
       const ease=a(.54+shift,.85+shift)
       const target=[L(43,min(44,lip[0]),ease),L(brace?24:17,lip[1],ease)-3*sin(PI*ease)]
       if(brace){
         palmR=[44,24-15*door,hold]
         palmL=[...target,arc]
         paw('fl',palmR,hold,46)
         paw('fr',palmL,arc,53)
       }else{
         palmR=[...target,arc]
         paw('fl',palmR,arc,54)
       }
     }
     if(grounded){
       const held=(a,b,c,d)=>w(a,b,c,d)
       // 坐骨还留在垫上，肩先让出一侧的重量，前脚才离地。
       const ready=desk?a(1.38+shift,1.83+shift):settle
       const onKeys=(name,phase,r,fwd=57)=>{
         const h=beat(phase)/6.4
         pose[name+'f']=L(26,fwd-2.1*h,ready)
         pose[name+'u']=L(12,18.4+15*h,ready)
         pose[name+'r']=L(phase?-13:13,r,ready)
       }
       onKeys('fr',0,29);onKeys('fl',1,-18,59)
       pose.cf=12+8*settle
       pose.cu=66-3*settle
       pose.kf=24+5*settle
       pose.ku=118-3*settle-up*.91/CA/z
       pose.support=pose.sink=pose.lean=pose.curl=0
       if(id==='begin'){
         const rise=held(.12,.36,.74,1.25),ack=pulse(.6,.77,1.05)
         pose.cu+=6*rise-3*ack; pose.cf+=4*ack
         pose.ku+=2*rise-5*ack; pose.kf+=5*ack
         pose.lean=3.3*rise; pose.curl=.37*pulse(.34,.74,1.44)
         V.lookPitch-=.10*ack
       }else if(id==='sight'){
         const peek=held(.29,.72,1.06,1.54),turnBack=u(.88,1.39)
         pose.lean=-9*peek-2*tip;pose.support=-5*held(.24,.46,.74,1.23)
         pose.cf+=7*peek;pose.cu-=5*peek
         pose.kf+=8*peek;pose.ku-=6*peek
         pose.flu+=5*pulse(.46,.60,.8);pose.flf+=6*u(.46,.8)
         pose.curl=.51*pulse(.54,.85,1.51)
         V.lookPitch-=.12*peek-.04*turnBack
       }else if(id==='think'||id==='reviewText'){
         const read=id==='reviewText',brace=held(.16,.42,2.46,2.79)
         const prop=held(.31,.84,2.09,2.57),leaf=read?held(.86,1.18,1.54,2.12):0
         const rest=held(.64,1.03,2.06,2.52)
         const settle=pulse(2.33,2.59,2.93)
         pose.support=6.9*brace
         pose.cf-=4*rest;pose.cu-=3.3*rest+1.8*leaf
         pose.lean=4*rest-4*leaf;pose.kf-=4*examine-5*leaf
         pose.ku-=9*rest+2.8*leaf+3.1*settle
         pose.hl-=.053*rest-.10*leaf;pose.curl=(read?-.46:.59)*pulse(.52,1.19,2.32)+.32*settle
         V.lookPitch-=.062*rest+.053*leaf
         // 托腮时手腕在下、爪背托住下颌。整理时另一爪沿键盘挪一行。
         pose.fru=L(pose.fru,91-4*leaf-4*rest,prop)
         pose.frf=L(pose.frf,50-8*rest+5*leaf,prop)
         pose.frr=L(pose.frr,56-7*leaf,prop)
         pose.cover=.51*rest;pose.flu+=5*pulse(.91,1.13,1.36)*+read;pose.flf+=8*leaf
       }else if(id==='puzzled'){
         const cock=held(.23,.62,1.23,1.82),peer=pulse(1.19,1.64,2.12)
         pose.cu+=4*cock-6*peer;pose.cf+=8*peer-5*cock
         pose.ku+=3*cock-8*peer;pose.kf+=9*peer-5*cock
         pose.frf-=6*cock;pose.fru+=15*held(.22,.44,.94,1.57)
         pose.lean=6*cock;pose.support=5*held(.16,.45,1.1,1.63)
         pose.curl=-.61*pulse(.43,.81,1.47)+.24*peer;V.lookPitch-=.12*peer
       }else if(id==='existing'){
         const lean=held(.24,.53,.94,1.48),check=held(.73,.90,1.01,1.34)
         pose.sink=.26*lean;pose.cf+=7*lean;pose.cu-=5*lean
         pose.ku-=6*lean;pose.kf+=9*lean;pose.lean=-3.6*check
         pose.flu+=6*check;pose.flf+=4*check
         pose.curl=-.31*pulse(.61,1.08,1.8)
       }else if(id==='solo'){
         const check=held(1.17,1.36,1.50,1.72),listen=held(1.61,1.95,2.08,2.51)
         pose.cf+=5*check-3*listen;pose.cu-=3*check-4*listen
         pose.ku+=6*listen-3*check;pose.lean=3*listen
         pose.fru+=5*check;pose.frf-=2*check
         pose.curl=.55*pulse(1.7,2.02,2.65)
       }else if(desk){
         const stopAtDoor=brace?wave(.03,.26,.92,1.28):0
         const take=fetch?wave(.12,.42,.74,1.21):0
         const bend=wave(.13,.53,.72,1.08),load=stop(.51+shift,.81+shift,1.26+shift)
         const heave=stop(.79+shift,1.15+shift,1.46+shift)
         const lift=wave(1.21+shift,1.45+shift,1.55+shift,1.91+shift)
         const headStart=id==='startWork'?pulse(.04,.21,.44):0
         pose.cu+=3*headStart-7*bend-4*load+5*heave+4*lift
         pose.cf+=17*bend+12*load-3*heave+4*lift+8*stopAtDoor
         pose.ku+=3*headStart-8*bend-5*load+4*heave+4*lift
         pose.kf+=12*bend+4*load-6*heave
         pose.lean=-7*bend-4*load+3.4*heave
         pose.sink=.27*bend+.22*load
         pose.curl=-.54*stop(.21,.54,1.11)+.75*stop(.79+shift,1.23+shift,1.65+shift)-.35*stop(1.53+shift,1.9+shift,2.41+shift)
         pose.support=-6*wave(-.025,.14,.47,.73)+5*wave(.75+shift,1.04+shift,1.57+shift,1.87+shift)
         V.lookPitch-=.108*bend+.062*load-.06*lift
         // 远爪推门，拉近电脑以后近爪才抬起。腕根在胸前折起，爪尖沿盖边翻转。
         const braceTop=brace?17-6*door:18
         const drag=wave(.28+shift,.51+shift,.73+shift,1.13+shift)
         const first=max(stopAtDoor,take,drag)
         const grab=at(35,19,19)
         const grabX=L(GX-5,min(GX-4,grab[0]+6),brace?0:drag)
         const grabY=L(braceTop,grab[1],brace?0:drag)
         palmR=[grabX,grabY,first]
         const followThrough=wave(.75+shift,1.09+shift,1.30+shift,1.71+shift)
         pose.flu+=16*followThrough;pose.flf+=21*followThrough;pose.flr-=7*followThrough
         paw('fl',palmR,first,43)
         const slip=wave(.56+shift,.83+shift,1.48+shift,1.82+shift)
         const lidAngle=PI+(1.32-PI)*open
         const pad=at(42+deskModel.depth+59*cos(lidAngle),11+59*sin(lidAngle),L(38,61,ss(open/.34)))
         const edge=at(42,19,36)
         const meet=ss(open/.13),release=ss((open-.418)/.21)
         const lower=at(63,24,30)
         const liftX=L(edge[0],pad[0],meet)
         const liftY=L(edge[1],pad[1],meet)
         palmL=[L(min(23,liftX),lower[0],release),L(liftY,lower[1],release),slip]
         paw('fr',palmL,slip,58)
       }
     }
     V.load=desk?ss(.59*reach+.95*settle+.25*pull):ss(focus);
     V.external=laptop>.002;portal(g,GX,GY,door)
     const settled=laptop>=1&&move===1&&open>=(grounded?.635:.54)
     const ink={...mt,edge:'#545c6f'}
     V.workArm=(c,pr,legs)=>{
       if(!settled)return
       for(const name of ['fr','fl']){
         const tip=pr(legs[name].toe)
         Rig.mitt(c,ink,tip[0],tip[1],.80,name==='fr'?-0.095:.093)
       }
     }
     if(settled)V.lap={open,k:1,f:42,yaw:deskModel.bodyYaw}
     V.gripping=desk?1-a(1.38+shift,1.83+shift):0
     V.pulling=desk?1-a(.56+shift,1.36+shift):0
     g.save();g.translate(x,y)
     const solved=Rig.draw(g,pose,V);g.restore()
     function touch(name,amount,tilt){
       if(amount<.09)return
       const at=solved.paws[name],cx=x+at[0],cy=y+at[1],radius=L(.18,.33,amount)
       Rig.mitt(g,{...mt,edge:T.line},cx,cy,radius,tilt)
     }
     const carry=()=>{
       if(palmR)touch('fl',palmR[2],.19)
       if(palmL)touch('fr',palmL[2],-.16)
     }
     if(!settled&&laptop>.002){
       g.save()
       if(door>.01){g.beginPath();g.moveTo(-145,-90);g.lineTo(GX,-90);g.ellipse(GX,GY,8*door,24*door,0,-PI/2,PI/2);g.lineTo(GX,90);g.lineTo(-145,90);g.clip()}
       g.translate(X,Y);g.scale(sc,sc)
       Rig.desk(g,mt,{yaw:yrDesk,f:42,open,k:K},()=>{
         if(open<=(grounded?.40:.2))return
         g.save();g.scale(1/sc,1/sc);g.translate(-X,-Y);carry();g.restore()
       });g.restore()
     }
     if(!settled&&open<=(grounded?.40:.2))carry()
     return {head:[hx,hy],earL:[hx-20,hy-29],earR:[hx+20,hy-29],full:true}
   }
   if(full<.99)Flow.floorLight(g,focus,xa*.4,0,1-full)

   if(!full&&tailHit>.01){
     const bend=tailHit*tailHit,thrust=sin(t*11)*2*bend
     g.save();g.lineCap='round'
     const own=pelt?.body.tail[0]||T.body,rim=rimColour()
     for(const c of rim?[rim,own]:[own]){
       g.beginPath();g.moveTo(-4,21);g.bezierCurveTo(5+39*bend,32,63*tailHit,27,65*tailHit,19-16*bend+thrust)
       g.strokeStyle=c;g.lineWidth=(c===own?8.56:11)*min(1,tailHit*4);g.stroke()
     }g.restore()
   }
   let hx,hy,wrists
   const embedded=full>.994&&open>.94&&move>.997&&laptop>.99
   if(full>.001){
     const held=focus*move
     const v={...view,yaw,lookYaw:.88*focus-turn,shadow:.135*full}
     // 同一根十八节尾巴。空闲顺脚弯回，工作时给工具让出位置，点投影时向外探出。
     const tuck=id==='tuck'?u(.3,1.67):max(tools,floor,sheet?.[2]||0)
     if(id==='tuck')v.sweepFoot=w(.28,1.68,2.11,2.81)
     const rightward=id==='tailTap'||(id==='parallel'&&t>5.6)
     const sweep=id==='tailTap'?1:w(5.6,6.4,7.86,8.61)
     f.tl=L(1.03,1.55,tailHit)
     v.tail=Array.from({length:18},(_,i)=>{
       const z=i/17,flick=sin(t*4.8-z*2)*ss((z-.48)*2)
       let a=3.67-.46*z+.2*flick*(1+tail),b=.8-.37*focus+z*(2.79+.85*tuck)
       if(id==='tailWave'){a-=.97*ss(z)*react+.53*flick*react;b-=1.25*z*react}
       if(id==='tuck'){a-=.18*tuck;b+=.87*tuck*z}
       if(rightward){
         a=L(a,3.49-.2*z-.31*tailHit-.95*ss((z-.6)/.4)*tailHit,sweep)
         b=L(b,3.74+z*.52,sweep)
       }
       return [a,b,0]
     })
     v.external=laptop>.002; if(embedded)v.lap={k:1,open,f:42}
     let x=xa,y=L(32,28,focus)+up*.58+pop
     for(const [side,n,p] of [[-1,'fr',left],[1,'fl',right]]){
       f[n+'f']=L(26,60,held);f[n+'r']=-side*(13+6*held);f[n+'u']=L(12,14+beat(side>0?1:0),held)
       if(p){
         const sx=(p.x-x)/scale,sy=(p.y-y)/scale,d=52
         f[n+'f']=L(f[n+'f'],sx*cos(yaw)+d*sin(yaw)-4,p.v)
         f[n+'r']=L(f[n+'r'],d*cos(yaw)-sx*sin(yaw),p.v)
         f[n+'u']=L(f[n+'u'],(d*SA-sy)/CA,p.v)
       }
     }
     if(full<1){
       const s=Rig.solve(f,v),r=s.pr(s.hc)
       x=L(xa-r[0]*scale,x,full);y=L(ya-r[1]*scale,y,full)
     }
     g.save();g.translate(x,y)
     v.tuck=1-ss((full-.12)/.7)
     if(full===1&&id.startsWith('file')&&Seat.active()){
       v.targetFeet={}
       for(const [n,p] of [['fr',left],['fl',right]])if(p){
         v.targetFeet[n]={X:183+(p.x-x)/scale/.687,Y:318+(p.y-y)/scale/.687,t:ss(p.v)}
       }
     }
     const b=Rig.draw(g,f,v);g.restore()
     hx=x+b.head[0];hy=y+b.head[1]
     if(full===1&&Seat.active()&&b.paws){
       wrists=[b.paws.fr,b.paws.fl].map(([sx,sy])=>[x+sx,y+sy])
     }
   }else{
     hx=headX;hy=headY
     g.save();g.translate(hx,hy+118*CA*scale)
     Rig.draw(g,{...f,kf:0,ku:118},{...view,working:focus>.5,only:'head'});g.restore()
   }
   if(floor>.01)g.restore()
   phones(g,hx,hy,scale,gear,bandColor,wave,t)
   if(laptop>.002&&!embedded){
     g.save()
     if(door>.01){g.beginPath();g.moveTo(-145,-90);g.lineTo(gx,-90);g.ellipse(gx,gy,8*door,24*door,0,-PI/2,PI/2);g.lineTo(gx,90);g.lineTo(-145,90);g.clip()}
     g.translate(deskX,deskY);g.scale(k,k)
     const F=22+full*20
     Rig.desk(g,mt,{yaw:L(deskModel.headYaw,deskModel.bodyYaw,full),f:F,open,k:min(1,laptop*2.35)},at=>{
       for(let i of [-1,1]){
         const a=at(F+(i>0?4:8),16,i>0?deskModel.near:deskModel.far)
         const v=(i>0?left:right)?.v||0
         const y=a[1]-beat(i>0?0:1)*1.83
         if(i>0&&!full&&left&&is('think','reviewText')){
           // Lift the very paw that was typing, in the same keyboard plane.
           // Keep the far one behind the lid. Neither splits into two dots.
           const x=L(a[0],(left.x-deskX)/k,v)
           const lift=L(y,(left.y-deskY)/k,v)-9*sin(PI*v)
           Rig.mitt(g,mt,x,lift,L(1,.476/k,v),left.r*v)
         }else Rig.mitt(g,mt,a[0],y,(1-v)*ss((open-.53)/.28)*(1-full))
       }
     });g.restore()
   }
   if(slides>.02)Flow.item(g,'knobs',closeBy?28:43,closeBy?6:0,()=>{
     g.save()
     if(closeBy){g.translate(28-5*(1-slides),6);g.scale(.72,.72)}
     else g.translate(43-11*(1-slides),0)
     g.globalAlpha*=slides
     for(let i of [0,1]){
       const v=i?1-knob:knob
       box(g,-18,-7+12*i,36,4,2,dark?'#485567':'#d7dfef')
       box(g,-18,-7+12*i,6+25*v,4,2,'#6598ee');oval(g,-12+25*v,-5+12*i,5,5,T.eye);oval(g,-12+25*v,-5+12*i,3.2,3.2,'#edf7ff')
     }
     g.restore()
   })
   if(tools>.002){g.save();g.translate(-62,0);Flow.item(g,'tool'+action,0,12,()=>ToolArt.draw(g,action,clock,opt));g.restore()}
   if(sheet)paper(g,...sheet)
   for(const [i,p] of [left,right].entries())if(p){
     if(!full&&i===0&&is('think','reviewText'))continue
     if(!wrists){palm(p.x,p.y,p.v,p.r,p.pad);continue}
     // Only expose the rounded toes once they come around the near edge.
     const contact=ss((p.v-.51)/.435)
     if(contact>0){
       const [x,y]=wrists[i]
       g.save();g.globalAlpha*=contact
       Rig.toes(g,{...mt,edge:T.line},x,y,.325,p.r,p.pad)
       g.restore()
     }
   }
   return {head:[hx,hy],earL:[hx-23,hy-34],earR:[hx+23,hy-34],full:!!full}
 }
 return {draw,display,phones,paper}
})()
;
const Alt = (() => {
  var I = { fur: "#0B0B0E", eye: "#2E8EFF", seam: "#3E4452", toe: "#8A95AB", rim: "#FFFFFF", portal: "#10275E", shadow: "#2A3346", tongue: "#FF8298", silver: "#C9D0DC", steel: "#AEB7C6", slate: "#8E98AA", coral: "#FF7873", sun: "#FFBD42", mint: "#39C8AE" };
  var N = Math.PI * 2, R = (e, t = 0, o = 1) => e < t ? t : e > o ? o : e, f = (e, t, o) => e + (t - e) * o;
  var y = (e, t = 0, o = 1) => {
    let s = R((e - t) / (o - t));
    return s * s * (3 - 2 * s);
  };
  function j(e, t, o, s, n) {
    return y(e, t, o) * (1 - y(e, s, n));
  }
  var ra = (e, t, o, s) => {
    let n = (r, a, c = {}) => {
      let { curve: l = 0, tilt: i = 0, gap: d = 25, drop: u = 0, corner: h = 0 } = c;
      return { w: r, h: f(a, 4, o), curve: l * f(1, 0.1, o), tilt: i, gap: d, drop: u, corner: h };
    };
    switch (e) {
      case "curious":
        return t < 0 ? n(14, 24, { tilt: -0.14, gap: 26, drop: 2 }) : n(19, 35, { tilt: -0.14, gap: 26, drop: 2 });
      case "confused":
        return t < 0 ? n(27, 10.4, { tilt: -0.17, gap: 27 }) : n(17, 34, { tilt: -0.1, gap: 27 });
      case "think":
        return n(18, 22, { tilt: -0.12, drop: 1 });
      case "focus":
        return n(17, 25, { drop: -4 });
      case "alert":
        return n(17, 32);
      case "surprise":
        return n(29, 42, { gap: 30, drop: 3 });
      case "excited":
        return n(27, 38, { gap: 28 });
      case "nervous":
        return n(14, 27, { tilt: t * 0.21, gap: 26 });
      case "shy":
        return n(14, 21, { gap: 24, drop: -2 });
      case "sad":
        return n(24, 10, { curve: -3, tilt: t * 0.32, gap: 26, drop: -4 });
      case "relaxed":
        return n(30, 9, { curve: -9, gap: 28, drop: -4 });
      case "sleep":
        return n(31, 8.6, { curve: -9, gap: 28, drop: -7 });
      case "tickle":
        return t < 0 ? n(28, 9, { curve: -6, gap: 27, drop: -2 }) : n(17, 32, { gap: 27 });
      case "proud":
        return n(33, 10.4, { curve: 11, tilt: t * -0.12, gap: 28, drop: -1 });
      case "joy":
        return s ? n(30, 10, { curve: 15, tilt: t * -Math.PI / 2, gap: 28, corner: 1 }) : n(36, 11.5, { curve: 16, gap: 29 });
      default:
        return n(33, 10.4, { curve: 13, gap: 28, drop: -1 });
    }

  }, At=1.94

  // Fixed 60 Hz pose sampling keeps spring and eyelid timing identical in
  // both forms. These are the motor targets for one clip, never product events.
  const lead={fetch:.29,lid:1.12,type:1.94,check:.48,nervous:1.18,joy:1.15,close:1.09,putaway:1.7}
  const desktop=new Set(['focus','check','nervous','proud','joy','give','close','putaway','failure','cancel','settings-work'])
  const reactAt={alert:.24,pet:.22,excited:.21,surprise:.22,sad:.22,face:.22,
    petlive:1.22,pat:.21,fish:.21,brush:.23,failure:.49}
  const closeAt={proud:.17,joy:0,give:.35,close:0,putaway:0}
  const liftAt={accept:.25,fetch:0,lid:0,type:0,single:.20,'cancel-open':.18}
  const step=1/60
  class Motor {
    constructor(id){
      this.id=id
      this.memory=on()
      this.travel={speed:0,phase:0,facing:0,turn:0,aperture:0,emerge:0,dive:0,peek:0,leap:0,landing:0,settle:0,crouch:0,lookBack:0,away:false}
      this.track=desktop.has(id)?At:0
      this.workTime=this.track?1.1:0
      this.sliders=+(id==='sliders-off')
      this.nervous=id==='nervous'
      // The brush appears six and a quarter seconds into this motion cycle.
      if(id==='brush'){
        for(let n=0;n<375;n++){
          this.time+=step
          this.blink=Math.max(0,this.blink-step)
          this.updateBlink(this.time)
        }
      }
      this.tick(0)
    }
    frame=0
    time=0
    rest=0
    gazeX=0
    gazeY=0
    turn=0
    pitch=0
    interest=0
    blink=0
    nextBlink=3.2
    tap=0
    earSide=0
    scanSide=0
    beams=[0,0]
    scan=Infinity
    propAmount=0
    propAge=0
    prop=null
    startleAt=-Infinity
    headset=0
    waiting=Infinity
    updateBlink(time){
      if(time<this.nextBlink)return
      this.blink=.19
      this.nextBlink=time+3+1.6*Math.abs(Math.sin(time*1.7))
    }
    tick(dt, project=true){
      const id=this.id,t=this.frame*step
      this.time+=dt
      const elapsed=at=>t-Math.max(0,Math.ceil(at*60-1e-4)-1)*step
      const since=at=>at!=null&&t+1e-4>=at?elapsed(at):Infinity
      const past=at=>t+1e-4>=at
      const blend=(a,b,speed)=>f(a,b,1-Math.exp(-speed*dt))
      this.age=since(id==='pet'&&past(1.25)?1.25:reactAt[id])
      this.trick=Number.isFinite(this.age)&&['pat','fish','brush'].includes(id)?id:null
      this.reaction=Number.isFinite(this.age)?this.trick?'tickle':
        id==='face'?'shy':id==='failure'?'sad':id==='petlive'?'pet':id:'alert'
      this.earSide=this.trick?1:0
      this.deliver=past(closeAt[id])?(Number.isFinite(this.deliver)?this.deliver:0)+dt:Infinity
      this.blink=Math.max(0,this.blink-dt)
      const blink=id==='blink'?(past(1.1)?1.1:.42):id==='petlive'?2.51:Infinity
      if(past(blink)&&this.frame===Math.ceil(blink*60))this.blink=.19-dt
      this.updateBlink(this.time)
      this.tap=R(this.tap+(id==='face'&&past(.22)&&!past(1.24)?dt:-dt)/.16)
      let gx=0,gy=0
      if(id==='hover'&&past(.24)){
        this.interest=.36*Math.exp(-elapsed(.24)*5)
        if(!past(1.10)){gx=.27;gy=-.3}
      }else if(id==='alert'&&past(.24)&&!past(1.58)){gx=-.84;gy=-.15}
      else if(id==='gaze'&&past(.3)&&!past(2.6)){
        gx=past(1.36)?.92:-.88;gy=past(1.36)?.56:-.65
      }else if(id==='petlive'&&past(.19)&&!past(1.88)){
        const k=past(1.21)?3:past(.88)?2:past(.55)?1:0
        gx=[-.45,.33,-.43,.46][k];gy=[.13,.11,.05,.18][k]
      }
      this.gazeX=blend(this.gazeX,gx,23)
      this.gazeY=blend(this.gazeY,gy,23)
      this.turn=blend(this.turn,this.gazeX,8)
      this.pitch=blend(this.pitch,this.gazeY,8)
      const knobs=id==='sliders'?elapsed(.18)>.17:
        id==='sliders-off'?t>.17&&!past(1.12):id==='settings-work'&&elapsed(.6)>.17&&!past(2.93)
      const lifting=past(liftAt[id])&&!(id==='cancel-open'&&past(1.45))
      const continued=(desktop.has(id)||id==='sliders-off')&&!Number.isFinite(this.deliver)&&
        !(id==='failure'&&past(.49)||id==='cancel'&&past(.34))
      this.running=lifting||continued
      // B057 carries the paper until B058 takes over the hinge. The latter
      // starts just before the fold. Starting a second fold here would wind
      // the lid back up during this handoff.
      const raise=!knobs&&(this.running||id==='give'||this.deliver<1.24)
      this.track=R(this.track+dt*(raise?(lifting?1:2.1):knobs?-4.4:-1.55),0,At)
      this.workTime=this.track===At?this.workTime+dt:0
      this.sliders=R(this.sliders+(knobs&&this.track<.35?dt:-dt)/.32)
      this.rest=this.track||knobs?0:this.rest+dt
      if(id==='play-home'){
        // Host handles movement at the pointer. Only emerge and land at home.
        // The door is wide enough before each part of the cat reaches it, and
        // closes once the cat is clear. Settle ends on the pose of the page's cat.
        const r=t-.13
        Object.assign(this.travel,{
          aperture:y(t,.08,.21)*(1-y(r,.16,.43)),
          emerge:1-y(r,0,.28),leap:Math.sin(Math.PI*R(r/.44)),
          landing:j(r,.34,.48,.52,.75),settle:y(r,.44,.76)
        })
      }
      // Keep the 60 Hz clock and the eyelid filter through a blink. Desk
      // poses have no body spring, so intermediate still holds need no rig.
      if(!project&&!this.blink)return
      this.sampled=this.sample()
      if(id==='play-home')this.sampled.bob=f(this.sampled.bob,-3.04,this.travel.settle)
      this.pose=poseFrame(this.memory,this.sampled,this.travel)
      if(id==='play-home')this.pose.m.yaw=f(this.pose.m.yaw,Math.PI/2,this.travel.settle)
    }
    sample({ forceEyesOpen: t = false } = {}) {
      let s = this.time, n = this.track, r = y(n, 0.36, 1.65), a = y(n, 1.38, At), c = y(n, 0.84, 1.43), l = j(n, 0.32, 0.64, 1.13, 1.51), i = j(n, 0.4, 0.88, 0.95, 1.48), d = j(n, 0.89, 1.28, 1.38, 1.7), u = j(this.deliver, 0.18, 0.54, 1.08, 1.36), h = false, p = (1 - Math.max(this.headset, this.sliders)) * j(this.waiting, 0.16, 0.4, 0.98, 1.24), m = y(this.headset), b = y(this.sliders), k = j(this.scan, 0, 0.26, 0.65, 0.99) * y(this.beams[this.scanSide > 0 ? 0 : 1]), v = y(this.propAmount), w = v * j(this.propAge % 4.6, 0, 0.34, 1.24, 1.55), g = this.id==='type' ? 0 : a * j(this.workTime % 5.4, 1.89, 2.2, 2.72, 3.09), P = false, C = P || h || this.nervous || this.deliver < 1.7, T = a * (1 - Math.max(k, w, g, Number(C))), F = this.reaction, M = j(this.age, 0, 0.12, F === "shy" ? 1.12 : 0.74, F === "shy" ? 1.52 : 1.05), B = F === "pet" ? M : 0, z = Math.max(this.tap, F === "shy" ? M : 0), H = y(this.age, 0.49, 0.8) * (1 - 0.68 * this.tap), U = j(s - this.startleAt, 0, 0.11, 0.24, 0.57), ne = j(n, 0, 0.19, 0.28, 0.49), oe=false, Q = this.age < 1.84 ? this.trick : null, Z = Q ? j(this.age, 0.06, 0.32, 1.47, 1.8) : 0, fe = R(this.gazeX, -1, 1), S = P && !h ? a * (1 - Math.max(k, w, u)) : 0, X = 0.49 + 0.12 * Math.sin(this.workTime * 3.5) - 0.55 * g, O = f(fe, X, r), x = f(this.gazeY, 0.59, r);
      O = f(O, -0.38, S), x = f(x, -0.79, S), O = f(O, 0.95, l), O = f(O, this.scanSide * 0.94, k), O = f(O, -0.94, w), x = f(x, -0.32, Math.max(k, w)), O = f(O, -0.62, u), O = f(O, 0.6, b);
      // The paw catches attention first. The eyes lead the head back up.
      const glance = Q === "pat" ? y(this.age, .44, .6) : 0;
      O = f(O, f(.78, -.68, glance), Z), x = f(x, f(.35, -.69, glance), Z), x = f(x, -0.15, Math.max(b, u));
      let re = f(this.turn, O, Math.max(r, l, w, k, u, b, Z)), he = f(this.pitch, x, Math.max(r, k, w, u)), G = oe ? "sleep" : Math.abs(fe) + Math.abs(this.gazeY) > 0.3 ? "alert" : "smile";
      n && (G = ne > 0.4 ? "alert" : l > 0.3 ? "curious" : P ? "think" : "focus"), h && (G = "curious"), this.nervous && (G = "nervous"), this.deliver < 1.2 && (G = u ? "proud" : "focus"), this.deliver >= 1.2 && this.deliver < 2.5 && !this.running && (G = "joy"), b && (G = "curious"), m && (G = false ? "joy" : "alert"), M > 0.1 && !m && !b && (!r || F !== "excited" && F !== "surprise") && (G = F === "pet" ? this.age < 0.53 ? "relaxed" : "tickle" : F), Z > 0.55 && (G = Q === "pat" ? "relaxed" : "confused");
      let le = G === "surprise" ? M : 0, Je = G === "excited" ? M * Math.abs(Math.sin(8 * this.age)) : 0, nt = G === "nervous" ? Math.sin(16 * s) : 0, zt = G === "sad" ? M : 0, Y = t ? 0 : Math.sin(Math.PI * this.blink / 0.19), _ = j(n, 0.09, 0.28, 0.32, 0.51), me = -10 * j(n, 1.34, 1.56, 1.74, 1.93) + 4 * g + 2.6 * Math.sin(s * 2.1) + 8 * _ - 7 * d - 7 * ne - 8 * this.interest - 11 * Je - 8 * le + 9 * zt, se = F === "tickle" && M ? M * Math.sin(this.age * 19) : 0, ae = -0.23 * Math.max(ne, U, le) + 0.29 * zt + 0.07 * nt + 0.19 * B + 0.22 * z + (oe ? 0.17 : 0);
      return { motionId: m ? "call" : b ? "settings" : u ? "deliver" : h ? "waiting" : l ? this.running ? "fetch" : "return" : a === 1 ? this.beams[0] ? "parallel" : v && this.prop ? this.prop : P ? "thinking" : "typing" : n ? "hinge" : G, trick: Q, magic: Z, trickTime: Q ? this.age : 0, reactionTime: Math.min(this.age, 60), t: s, q: n, work: r, rise: c, door: l, reach: i, lift: d, lid: a, paper: u, knock: p, wait: h, headset: m, sliders: b, typing: T, call:null, callGear: this.callGear, scan: k, scanSide: this.scanSide, tool: v, toolId: this.prop, toolTime: this.propAge, beams: this.beams.map((Ye) => y(Ye)), thinking: P, check: g, mood: G, shy: z, peek: H, pet: B, reaction: M, full: !!false, idle: this.rest, turn: re, pitch: he, x: O, y: x, bob: me, alert: U, roll: 0.12 * re + 0.035 * nt - 0.13 * S + 0.12 * B * Math.sin(7 * s) - 0.09 * i - 0.09 * (G === "confused" ? 1 : 0), left: ae + 0.16 * Math.max(0, re) + (this.earSide <= 0 ? 0.23 * se : 0), right: ae - 0.16 * Math.min(0, re) + (this.earSide > 0 ? 0.23 * se : 0), eyes: [-1, 1].map((Ye) => ra(G, G === "tickle" && this.earSide > 0 ? -Ye : Ye, Y, !m)) };
    }
  };
  var { sin: Ve, cos: co, PI: Xo } = Math, Ys = { hf: -42, hu: 62, hr: 31, arch: 1, cf: 28, cu: 63, cr: 30, kf: 50, ku: 114, hp: 0, hy: 0, hl: 0, flf: 33, flu: 12, flr: -17, frf: 33, fru: 12, frr: 17, blf: -48, blu: 12, blr: -19, brf: -48, bru: 12, brr: 19, tp: 1.86, tc: -0.02, ty: 0, tw: 0, tb: 0.95, tk: 1.15, tl: 1, tr: 1, tq: 0, lift: 0, k: 0, sq: 0, ear: 0, earL: 0, earR: 0, mouth: 0, cover: 0 }, pt = Object.keys(Ys), gt = ["fl", "fr", "bl", "br"], K = (e, t) => ({ ...e, ...t }), ee = (e, t) => {
    let o = { ...e };
    for (let s of pt) o[s] += t[s] ?? 0;
    return o;
  }, Ie = (e, t, o) => {
    let s = { ...e };
    for (let n of pt) s[n] = f(e[n], t[n], o);
    return s;
  }, Qt = (e) => K(Ys, e), js = { tb: 0, tk: 0, tp: 3.42, tc: 0, ty: 0.15, tw: 0.4 }, D = { stand: Qt({}), sit: Qt({ ...js, tl: 1.32, hf: -22, hu: 36, hr: 37, arch: 6, cf: 12, cu: 66, cr: 29, kf: 24, ku: 118, flf: 26, frf: 26, flr: -13, frr: 13, blf: 6, brf: 6, blr: -34, brr: 34 }), loaf: Qt({ ...js, tl: 1.2, hf: -32, hu: 35, hr: 36, arch: 3, cf: 20, cu: 38, cr: 34, kf: 40, ku: 80, flf: 44, frf: 44, flr: -15, frr: 15, blf: -20, brf: -20, blr: -34, brr: 34 }), sleep: Qt({ tl: 0.94, tr: 0.78, tb: 0, tk: 0, hf: -34, hu: 35, hr: 36, arch: 2, cf: 22, cu: 32, cr: 31, kf: 58, ku: 47, hp: -0.3, hl: 0.1, flf: 50, frf: 44, flr: -6, frr: 14, blf: -8, brf: -8, blr: -10, brr: 20, tp: 3.5, tc: 0, ty: -0.12, k: 0.024, ear: 0.2 }), crouch: Qt({ tb: 0.2, tk: -1, hf: -40, hu: 46, hr: 30, arch: -3, cf: 26, cu: 33, cr: 27, kf: 56, ku: 66, hp: 0.06, flf: 52, frf: 44, blf: -36, brf: -46, tp: 2.5, tc: 0.03, ear: 0.12 }), stretch: Qt({ tb: 0.8, tk: 0.9, hf: -34, hu: 64, hr: 29, arch: -9, cf: 26, cu: 31, cr: 27, kf: 50, ku: 60, hp: 0.12, flf: 92, frf: 88, blf: -42, brf: -42, tp: 1.55, tc: 0.12, ear: 0.3 }), pounce: Qt({ tb: 0.5, tk: -0.7, hf: -44, hu: 58, hr: 29, arch: 0, cf: 30, cu: 38, cr: 27, kf: 58, ku: 72, flf: 72, frf: 72, flr: -16, frr: 16, blf: -54, brf: -54, tp: 1.9, tc: 0.12 }) }, Lt = (e, t, o) => R((e - t) / (o - t)), vt = (e) => 1 - (1 - e) ** 3, No = (e) => e * e * e;
  function mn(e, t) {
    for (let o = t.length - 1; o > 0; o--) {
      let [s, n] = t[o - 1], [r, a, c = y] = t[o];
      if (e >= r) return a;
      if (e >= s) return Ie(n, a, c(Lt(e, s, r)));
    }
    return t[0][1];
  }
  function $e(e, t, o = 1) {
    let s = Ve(t * 2.1) * o;
    return ee(e, { hr: s * 0.7, cr: s * 1.1, cu: s * 0.5, ku: s * 1.3 });
  }
  function Bn(e, t, o, s, n, r) {
    return t === "fl" ? K(e, { flf: f(e.flf, s, o), flu: f(e.flu, n, o), flr: f(e.flr, r, o) }) : K(e, { frf: f(e.frf, s, o), fru: f(e.fru, n, o), frr: f(e.frr, r, o) });
  }
  var Sn = (e) => K(e, { hy: -e.hy, hl: -e.hl, k: -e.k, ty: -e.ty, tw: -e.tw, earL: e.earR, earR: e.earL, flf: e.frf, frf: e.flf, flu: e.fru, fru: e.flu, flr: -e.frr, frr: -e.flr, blf: e.brf, brf: e.blf, blu: e.bru, bru: e.blu, blr: -e.brr, brr: -e.blr });
  function Zt(e, t, o) {
    let s = e * N;
    if (!t) {
      let h = (v) => {
        let w = (e + v) % 1, g = (w - 0.58) / 0.42;
        return w < 0.58 ? [25 * o * (1 - 2 * w / 0.58), 0] : [25 * o * (2 * y(g) - 1), 16 * Ve(Xo * g)];
      }, [p, m, b, k] = [0, 0.25, 0.5, 0.75].map(h);
      return ee(D.stand, { blf: p[0], blu: p[1], flf: m[0], flu: m[1], brf: b[0], bru: b[1], frf: k[0], fru: k[1], hu: 2.4 * Ve(s * 2), cu: -2.4 * Ve(s * 2 + 0.6), ku: 2.2 * Ve(s * 2 - 0.4), kf: 1.6 * co(s * 2), hl: 0.045 * Ve(s) });
    }
    let n = co(s), r = Ve(s), a = (h) => [30 + 48 * o * co(s - 0.12 - h), 12 + 20 * Math.max(0, -Ve(s - 0.12 - h))], c = (h) => [-40 - 50 * o * co(s + 0.12 - h), 12 + 18 * Math.max(0, Ve(s + 0.12 - h))], [l, i, d, u] = [a(0), a(0.4), c(0), c(0.4)];
    return K(D.stand, { hf: -44 - 15 * n, cf: 28 + 13 * n, kf: 58 + 13 * n, hu: 55 - 3 * n + 4 * r, cu: 54 + 3 * n - 5 * r, ku: 94 + 2 * n - 4 * r, arch: 4 - 9 * n, hr: 32 - 2 * n, cr: 30 - 1.5 * n, lift: 5 + 7 * n, tp: 2.8, tc: 0.012, tb: 0, tk: -0.75, ear: 0.18, hp: 0.04 * r, flf: l[0], flu: l[1], frf: i[0], fru: i[1], blf: d[0], blu: d[1], brf: u[0], bru: u[1] });
  }
  function $s(e) {
    let t = y(e, 0, 0.35) * (1 - y(e, 2.1, 2.45)), o = Ve(e * 13);
    return Ie(D.sit, K(D.sit, { frf: 58, fru: 84 + o * 4, frr: 6, hp: 0.02 + o * 0.07, hl: 0.16, ku: 116 + o * 2, mouth: 0.4 + 0.4 * o }), t);
  }
  function uo(e) {
    let t = Ve(e * 1.745);
    return ee(D.sleep, { hr: t * 1.6, cr: t * 1.4, ku: t * 1.5, hu: t * 0.8 });
  }
  var Dn = 2.6, ho = (e) => mn(e, [[0, D.sleep], [0.35, K(D.loaf, { k: 8e-3 })], [0.7, D.loaf], [1.05, D.stretch], [1.65, ee(D.stretch, { flf: 5, frf: 5, hu: 3, tc: 0.05 })], [2.05, D.stand], [2.2, K(D.stand, { hl: 0.2 })], [2.32, K(D.stand, { hl: -0.2 })], [Dn, D.stand]]);
  function po(e) {
    let t = K(D.stand, { arch: 20, hf: -32, cf: 22, hu: 70, cu: 70, kf: 38, ku: 124, flf: 34, frf: 34, blf: -34, brf: -34, flr: -24, frr: 24, blr: -26, brr: 26, ear: -0.1, tp: 1.95, tb: 0.2, tk: 0.3, tc: 0, tl: 0.85 }), o = K(t, { hu: 58, cu: 56, ku: 108, arch: 12 });
    return ee(mn(e, [[0, D.stand], [0.07, ee(D.crouch, { ku: 14 })], [0.2, t, vt], [0.47, t], [0.54, ee(o, { sq: 0.07 })], [0.66, o], [1.3, o], [1.9, D.stand]]), { lift: Ve(Xo * Lt(e, 0.07, 0.47)) * 30 });
  }
  var Ko = (e) => K(D.sit, { hl: f(0.17, 0.06, e), hp: f(-0.05, 0.05, e), hy: f(0.14, 0, e), kf: 26, ku: 116, ear: 0.24, cover: 1, frf: f(88, 86, e), fru: f(121, 88, e), frr: f(38, 40, e) }), _o = 1.35, Gs = (e) => ee(mn(e, [[0, D.sit], [0.16, ee(D.crouch, { ku: 12 })], [0.3, ee(D.stand, { flf: 16, frf: 16, flu: 26, fru: 26, ku: 6, hp: 0.16 }), vt], [0.58, D.stand], [0.66, ee(D.stand, { sq: 0.08, ku: -6 })], [0.86, D.stand], [_o, D.sit]]), { lift: Ve(Xo * Lt(e, 0.16, 0.58)) * 34 }), fo = 1.15, Os = 0.5, aa = 0.88;
  function Ws(e) {
    let t = e < Os ? Ve(e * 30) * Lt(e, 0.08, 0.5) : 0, o = ee(D.crouch, { flf: 18, frf: 18 });
    return { yaw: t * 0.05, pose: ee(mn(e, [[0, D.stand], [0.14, D.crouch, vt], [Os, D.crouch], [0.6, K(D.pounce, { lift: 14 }), vt], [0.74, K(D.pounce, { lift: 34, blf: -74, brf: -74, blu: 22, bru: 22 }), vt], [aa, o, No], [0.95, K(o, { sq: 0.06 })], [fo, D.stand]]), { blr: t * 2, brr: t * 2 }) };
  }
  function Vs(e) {
    let t = K(D.pounce, { flf: 46, frf: 46, flu: 16, fru: 16, blf: -62, brf: -62, blu: 30, bru: 30, tp: 2.7, tc: 0.03, tb: 0.1, tk: -0.2, tl: 0.8 }), o = Lt(e, 0.13, 0.34), s = Lt(e, 0.32, 0.94);
    return { pitch: -0.75 * y(o) - 0.75 * y(s, 0, 0.5), pose: ee(mn(e, [[0, D.stand], [0.13, ee(D.crouch, { sq: 0.05 }), vt], [0.31, t, vt], [1, t]]), { lift: 26 * vt(o) - 390 * (0.35 * No(s) + 0.65 * s * s), tp: 0.45 * Ve(e * N * 5) * y(e, 0.5, 0.64) }) };
  }
  var Jo = 0.78;
  function Us(e) {
    let t = K(D.stand, { flf: 40, frf: 40, flu: 40, fru: 40, flr: -26, frr: 26, ku: 122, hp: 0.14, blu: 16, bru: 16, tp: 3.6, tb: 0, tk: 0, ear: 0.1 });
    return ee(mn(e, [[0, t], [0.34, t], [0.5, ee(D.stand, { sq: 0.02 })], [0.57, ee(D.stand, { sq: 0.1, ku: -8, cu: -5, hu: -5 }), vt], [Jo, D.stand]]), { lift: f(-250, 40, vt(Lt(e, 0, 0.32))) * (1 - No(Lt(e, 0.32, 0.5))) });
  }
  var { sin: zn, cos: ia, PI: la } = Math, en = 18, Xs = { stand: [0.34, 0.2, 1.2, 1, 4.5, 0.75], walk: [0.24, 0.5, 1.2, 1], run: [0.2, 0.9, 1.2, 1.25], sit: [0.16, 0.18, 1.8, 1, 3.5, 0.9], lick: [0.14, 0.18, 1.8, 1, 4, 0.7], loaf: [0.12, 0.15, 2, 1, 4.5, 0.7], sleep: [0.02, 0.12, 2, 1, 9, 0.3], wake: [0.12, 0.4, 1.8, 1], pounce: [0.24, 1.3, 2.4, 1.3], excited: [0.3, 0.9, 2.4, 1.2], shy: [0.08, 0.2, 2, 1.1], startle: [0.02, 0.3, 2, 2.4], desk: [0.14, 0.2, 1.8, 1, 3.5, 0.7], ask: [0.14, 0.35, 1.8, 1], done: [0.12, 0.6, 1.5, 1.3] };
  function tn() {
    return { muscle: [0, 0.2, 2, 1], phase: 0, sinceFlick: 9, nextFlick: 2.5, flick: 0, side: 1, count: 0, yaw: 0, links: [], speed: [] };
  }
  function Ln(e, t) {
    return Array.from({ length: en }, (o, s) => {
      let n = s / (en - 1), r = n * 9, [a, c] = t?.(n) ?? [0, 0], l = f(f(2.75, 1.75, y(n, 0, 0.3)), 0.55, y(n, 0.26, 0.42)) + 4.5 * R((n - 0.42) / 0.58), i = e.tp + e.tc * r * (1 + r * 0.05) + e.tb * (1 - y(n, 0, 0.36)) + e.tk * y(n, 0.42, 1), d = f(i, l, e.tq) + c, u = Math.abs(ia(d));
      return [d, e.ty + e.tw * r + a * u, a * (1 - u)];
    });
  }
  function bn(e, t, o, s, n) {
    let [r, a, c, l, i = 0, d = 0] = Xs[n] ?? Xs.sit, u = 1 - Math.exp(-t * 3);
    [r, a, c, l].forEach((v, w) => {
      e.muscle[w] = f(e.muscle[w], v, u);
    }), l > 2 && (e.muscle[3] = l), e.phase += t * e.muscle[1] * N, e.sinceFlick += t, i && (e.nextFlick -= t) < 0 && (e.nextFlick = i * (0.6 + 0.9 * Math.abs(zn(++e.count * 12.9))), e.sinceFlick = 0, e.side = -e.side, e.flick = d);
    let h = R(e.sinceFlick / 1.6), p = e.flick * e.side * zn(N * y(h)) * zn(la * h), m = Ln(o, (v) => {
      let w = e.muscle[0] * v ** e.muscle[2], g = y(v, 0.5, 1);
      return [zn(e.phase - v * 1.9) * w + p * g, 0.8 * zn(e.phase * 0.73 + 1 - v * 1.9) * w + p * 0.45 * g];
    });
    if (!e.links.length) e.links = m.map(([v, w, g]) => [v, s - w, g]), e.speed = m.map(() => [0, 0, 0]);
    else {
      let v = Math.round((s - e.yaw) / N) * N;
      if (v) for (let w of e.links) w[1] += v;
    }
    e.yaw = s;
    let b = Math.ceil(t * 120), k = t / Math.max(1, b);
    for (let v = 0; v < b; v++) for (let w = 0; w < en; w++) {
      let g = w / (en - 1), P = e.links[w], C = e.speed[w], T = f(9, 5.5, g) * e.muscle[3], F = [T, f(24, 9, Math.sqrt(g)) * e.muscle[3], T], M = [m[w][0], s - m[w][1], m[w][2]];
      for (let z = 0; z < 3; z++) C[z] = (C[z] + F[z] ** 2 * k * (M[z] - P[z])) / (1 + F[z] * k) ** 2, P[z] += C[z] * k;
      if (!w) continue;
      let B = P[1] - e.links[w - 1][1] + m[w][1] - m[w - 1][1];
      Math.abs(B) > 0.2 && (P[1] -= B - Math.sign(B) * 0.2);
    }
    return e.links.map(([v, w, g]) => [v, s - w, g]);
  }
  var { sin: Me, cos: Pe, PI: Zs } = Math, er = 0.42, De = Me(er), st = Pe(er), mo = 4.2;
  function mt(e, t, o, s) {
    return [e * Pe(s) - o * Me(s), (e * Me(s) + o * Pe(s)) * De - t * st];
  }
  function Fe(e, t, o = 1, s = 26) {
    for (let n = 0; n < s; n++) {
      let r = Pe(n / s * N), a = Me(n / s * N), c = t[0], l = -1 / 0;
      for (let u of t) {
        let h = u[0] * r + u[1] * a + u[2];
        h > l && (l = h, c = u);
      }
      let i = c[0] + c[2] * r, d = (c[1] + c[2] * a) * o;
      n ? e.lineTo(i, d) : e.moveTo(i, d);
    }
    e.closePath();
  }
  function ot(e) {
    let t = new Path2D();
    for (let o = 1; o < e.length; o++) Fe(t, [e[o - 1], e[o]], 1, 22);
    return t;
  }
  var Ns = 46;
  function ca(e, t) {
    let { yaw: o, pitch: s = 0, bend: n = 0, tuck: r = 0 } = t, a = Pe(o), c = Me(o), l = Pe(s), i = Me(s), d = 1 - e.sq, u = 1 + e.sq * 0.55, h = [], p = (Y, _, me) => {
      let se = Y * l - _ * i;
      return [se * a - me * c, Y * i + _ * l, se * c + me * a];
    }, m = (Y, _, me, se) => {
      let ae = Y, Te = me * u;
      if (Math.abs(se) > 1e-4) {
        let $ = 1 / se - Te;
        ae = Me(se * Y) * $, Te = 1 / se - Pe(se * Y) * $;
      }
      let Ye = p(ae, _ * d - Ns, Te);
      return [Ye[0], Ye[1] + Ns, Ye[2]];
    }, b = ([Y, _, me], se) => {
      let ae = [Y, _, me, se];
      return h.push(ae), ae;
    }, k = e.k + n, v = [0, 0.25, 0.5, 0.75, 1].map((Y) => {
      let _ = 4 * Y * (1 - Y);
      return b(m(f(e.hf, e.cf, Y), f(e.hu, e.cu, Y) + e.arch * _, 0, k), f(e.hr, e.cr, Y) - 4.5 * _);
    }), w = v[4], g = m(e.kf, e.ku, e._seat ? e.lean||0 : 0, k);
    if(t.offerX){g[0]+=t.offerX;g[1]+=t.offerY}
    h.push([...g, 56]);
    let P = e.hy + k * e.kf + (t.lookYaw ?? 0), C = e.hp + (t.lookPitch ?? 0) + 0.06 + 0.2 * Me(o + P), T = Pe(P), F = Me(P), M = Pe(C), B = Me(C), z = Pe(e.hl), H = Me(e.hl), U = (Y, _, me) => {
      let se = Y * z + _ * H, ae = _ * z - Y * H, Te = me * M - ae * B;
      return p(Te * T - se * F, me * B + ae * M, Te * F + se * T);
    }, ne = (Y, _, me) => {
      let se = U(Y, _, me);
      return [g[0] + se[0], g[1] + se[1], g[2] + se[2]];
    }, oe = [-1, 1].map((Y) => {
      let _ = R(e.ear + (Y < 0 ? e.earL : e.earR), -0.3, 1.2), me = (se, ae, Te) => b(ne(Y * se, ae, Te), 5.4);
      return [me(13, 38, 9), me(58, 8, 8), me(37, 20, -30), me(f(47, 72, _), f(80, 36, _), f(-7, -32, Math.max(0, _)))];
    }), Q = b([f(w[0], g[0], 0.62), f(w[1], g[1], 0.62), f(w[2], g[2], 0.62)], 25), Z = (Y) => {
      let _ = Y[0] === "f", me = Y[1] === "l" ? -1 : 1, se = e[`${Y}f`], ae = e[`${Y}u`], Te = e[`${Y}r`], Ye = _ ? e.cf + 3 : e.hf - 1, $ = _ ? e.cu - 8 : e.hu - 7, L = me * (_ ? 12 : 14), ce = Math.hypot(se - Ye, ae - $, Te - L), ue = Math.max(0, 50 - ce) * 0.62, ye = (Ye + se) / 2 + (_ ? -ue * 0.55 : ue), je = Math.max(12, ($ + ae) / 2 + ue * 0.15), Qe = _ && ae > 60 ? e.cover : 0, _t = b(m(Ye, $ + Qe * 4, L, k), _ ? f(20, 13, Qe) : 26), io = b(m(ye, je, (L + Te) / 2 + me * ue * 0.2, k), _ ? f(12.5, 11, Qe) : 14), ea = b(m(se, ae, Te, e.k), 10.5 + Qe * 4), Wo = R((ae - 14) / 34), Bs = ce * 0.5 + 1, ta = b(m(se + f(7, (se - ye) / Bs * 8, Wo), ae + f(-1, (ae - je) / Bs * 8, Wo), Te, e.k), 11 + Qe * 4.5);
      return { top: _t, mid: io, paw: ea, toe: ta, up: Wo };
    }, fe = { fl: Z("fl"), fr: Z("fr"), bl: Z("bl"), br: Z("br") }, S = 1 - r, X = 7.5 * e.tl * f(0.12, 1, S), O = (Y) => f(5, f(13, 12, y(Y / en)), S) * e.tr, x = t.tail ?? Ln(e), A = e.hf - e.hr * 0.72, re = e.hu + e.hr * 0.32, he = 0, G = m(A, re, he, k), le = m(A, re, he, e.k), Je = [b(G, O(0))];
    for (let Y = 1; Y <= en; Y++) {
      let [_, me, se] = x[Y - 1], ae = Pe(se);
      A += Pe(_) * Pe(me) * X * ae, re += Me(_) * X * ae, he += (Me(se) - Pe(_) * Me(me) * ae) * X, s || (re = Math.max(re, 7 + (O(Y) - 7) * 0.8));
      let Te = m(A, re, he, e.k);
      Je.push(b([Te[0] - le[0] + G[0], Te[1] - le[1] + G[1], Te[2] - le[2] + G[2]], O(Y)));
    }
    let nt = e.lift;
    if (Math.abs(s) > 0.02) {
      let Y = Math.min(...h.map((_) => _[1] - _[3]));
      nt -= Y * Math.min(1, Math.abs(Me(s / 2)) * 3);
    }
    let zt = (Y) => [Y[0], Y[2] * De - (Y[1] + nt) * st];
    return { spine: [...v, Q], centre: g, ears: oe, legs: fe, tail: Je, lift: nt, headDir: U, onHead: ne, flat: zt, depth: (Y) => Y[2] * st + Y[1] * De };
  }
  var it = 2.5, ft = new Float32Array(0), wn = ft, Rt = ft, Qo = (e, t, o) => {
    let s = o - Math.abs(e - t);
    return s > 0 ? Math.min(e, t) - s * s / (4 * o) : Math.min(e, t);
  };
  function Ks(e, t, o, s) {
    let n = 1 / 0, r = 1 / 0, a = -1 / 0, c = -1 / 0, l = ([w, g, P]) => {
      n = Math.min(n, w - P), r = Math.min(r, g - P), a = Math.max(a, w + P), c = Math.max(c, g + P);
    };
    l([e.x, e.y, Math.max(e.a, e.b)]);
    for (let w of [...t.flat(), o, ...s.map((g) => g.chain)]) w.forEach(l);
    n -= 9, r -= 9;
    let i = Math.ceil((a + 9 - n) / it) + 1, d = Math.ceil((c + 9 - r) / it) + 1, u = i * d;
    ft.length < u && (ft = new Float32Array(u * 1.4), wn = new Float32Array(u * 1.4), Rt = new Float32Array(u * 1.4)), ft.fill(99, 0, u);
    let h = (w) => {
      let g = i, P = d, C = 0, T = 0;
      for (let [F, M, B] of w) g = Math.min(g, (F - B - 14 - n) / it), P = Math.min(P, (M - B - 14 - r) / it), C = Math.max(C, (F + B + 14 - n) / it), T = Math.max(T, (M + B + 14 - r) / it);
      return [Math.max(0, g | 0), Math.max(0, P | 0), Math.min(i - 1, Math.ceil(C)), Math.min(d - 1, Math.ceil(T))];
    }, p = ([w, g, P, C], T) => {
      for (let F = g; F <= C; F++) for (let M = w; M <= P; M++) T(F * i + M, n + M * it, r + F * it);
    }, m = (w,g)=>{
      for(let q=1;q<g.length;q++){
        let [x0,y0,r0]=g[q-1], [x1,y1,r1]=g[q];
        const dx=x1-x0,dy=y1-y0,dr=r1-r0,len=dx*dx+dy*dy||1e-6;
        const [l0,t0,r2,b0]=h([g[q-1],g[q]]);
        for(let y0i=t0;y0i<=b0;y0i++){
          const dy0=(r+y0i*it)-y0, row=y0i*i;
          for(let xx=l0;xx<=r2;xx++){
            const dx0=(n+xx*it)-x0, t0i=R((dx0*dx+dy0*dy)/len);
            const X=dx0-dx*t0i,Y=dy0-dy*t0i;
            const dist=Math.sqrt(X*X+Y*Y)-r0-dr*t0i;
            if(dist<w[row+xx])w[row+xx]=dist;
          }
        }
      }
    };
    m(ft,o);
    for(let {chain:w,blend:g} of s){
      Rt.fill(99,0,u);m(Rt,w);p(h(w),P=>{ft[P]=Qo(ft[P],Rt[P],g)});
    }
    let b=Pe(e.angle), k=Me(e.angle);
    for(let row=0;row<d;row++){
      let T=r+row*it-e.y;
      for(let col=0;col<i;col++){
        let C=n+col*it-e.x,F=(C*b+T*k)/e.a,M=(T*b-C*k)/e.b;
        let B=Math.sqrt(F*F+M*M),df=F/e.a,dm=M/e.b,z=Math.sqrt(df*df+dm*dm);
        wn[row*i+col]=z<1e-6?-Math.min(e.a,e.b):B*(B-1)/z;
      }
    }
    for(let w of t){
      Rt.fill(99,0,u);
      for(let g of w){
        let [P,C,T]=g,F=Math.sign((C[0]-P[0])*(T[1]-P[1])-(C[1]-P[1])*(T[0]-P[0]))||1;
        let [left,top,right,bottom]=h(g);
        let edge=g.map(([x,y],j)=>{
          let end=g[(j+1)%3],dx=end[0]-x,dy=end[1]-y;
          return {x,y,dx,dy,len:dx*dx+dy*dy||1e-6};
        });
        for(let row=top;row<=bottom;row++){
          let z=r+row*it;
          for(let col=left;col<=right;col++){
            let B=n+col*it,H=Infinity,U=true;
            for(let j=0;j<3;j++){
              const {x,y,dx,dy,len}=edge[j];
              const a=B-x,c=z-y,k0=R((a*dx+c*dy)/len);
              const a0=a-dx*k0,c0=c-dy*k0;
              H=Math.min(H,a0*a0+c0*c0);
              if((dx*c-dy*a)*F<0)U=false;
            }
            let ne=(U?-1:1)*Math.sqrt(H)-P[2];
            if(ne<Rt[row*i+col])Rt[row*i+col]=ne;
          }
        }
      }
      p(h(w.flat()),g=>{wn[g]=Qo(wn[g],Rt[g],7)});
    }
    let v = _s(wn, i, d, n, r);
    if (!o.length) return { head: v, whole: v };
    for (let w = 0; w < u; w++) ft[w] = Qo(ft[w], wn[w], 8);
    return { head: v, whole: _s(ft, i, d, n, r) };
  }
  var ua = [[], [3, 0], [0, 1], [3, 1], [1, 2], [3, 0, 1, 2], [0, 2], [3, 2], [2, 3], [2, 0], [0, 1, 2, 3], [2, 1], [1, 3], [1, 0], [0, 3], []];
  function _s(e, t, o, s, n) {
    let r = /* @__PURE__ */ new Map(), a = /* @__PURE__ */ new Map(), c = (i, d, u) => {
      let h = (d * t + i) * 2 + u;
      if (!a.has(h)) {
        let p = e[d * t + i], m = p / (p - (u ? e[(d + 1) * t + i] : e[d * t + i + 1]));
        a.set(h, u ? [s + i * it, n + (d + m) * it] : [s + (i + m) * it, n + d * it]);
      }
      return h;
    };
    for (let i = 0; i < o - 1; i++) for (let d = 0; d < t - 1; d++) {
      let u = i * t + d, h = +(e[u] < 0) | +(e[u + 1] < 0) << 1 | +(e[u + t + 1] < 0) << 2 | +(e[u + t] < 0) << 3; if(!h||h===15)continue; let p=ua[h], m = (b) => b === 0 ? c(d, i, 0) : b === 1 ? c(d + 1, i, 1) : b === 2 ? c(d, i + 1, 0) : c(d, i, 1);
      for (let b = 0; b < p.length; b += 2) r.set(m(p[b]), m(p[b + 1]));
    }
    let l = new Path2D();
    for (let i of [...r.keys()]) {
      let d = [], u = i;
      for (; u !== void 0 && r.has(u); ) {
        d.push(a.get(u));
        let v = r.get(u);
        r.delete(u), u = v;
      }
      let h = d.length;
      if (h < 4) continue;
      let p = 0, m = 0;
      if (d.forEach((v, w) => {
        let g = d[(w + 1) % h];
        p += v[0] * g[1] - g[0] * v[1], m += Math.hypot(g[0] - v[0], g[1] - v[1]);
      }), Math.abs(p) < Math.max(420, m * mo * 1.4)) continue;
      let b = d.map((v, w) => {
        let g = d[(w + h - 1) % h], P = d[(w + 1) % h];
        return [(g[0] + 2 * v[0] + P[0]) / 4, (g[1] + 2 * v[1] + P[1]) / 4];
      }), k = b[h - 1];
      l.moveTo((k[0] + b[0][0]) / 2, (k[1] + b[0][1]) / 2), b.forEach((v, w) => {
        let g = b[(w + 1) % h];
        l.quadraticCurveTo(v[0], v[1], (v[0] + g[0]) / 2, (v[1] + g[1]) / 2);
      }), l.closePath();
    }
    return l;
  }
  function Rn(e, t) {
    let o = e.length - 1, s = [];
    for (let n = 0; n < o; n++) {
      let r = e[Math.max(0, n - 1)], a = e[n], c = e[n + 1], l = e[Math.min(o, n + 2)];
      for (let i = 0; i < t; i++) {
        let d = i / t, u = (h) => 0.5 * (2 * a[h] + (c[h] - r[h]) * d + (2 * r[h] - 5 * a[h] + 4 * c[h] - l[h]) * d * d + (3 * a[h] - r[h] - 3 * c[h] + l[h]) * d * d * d);
        s.push([u(0), u(1), u(2)]);
      }
    }
    return s.push(e[o]), s;
  }
  var Hn = deskModel.depth, lt = 55;
  function In(e, t, o, s, n, r) {
    let a = new Path2D();
    return [[o - r, n - r], [t + r, n - r], [t + r, s + r], [o - r, s + r]].forEach(([l, i], d) => {
      for (let u = 0; u <= 5; u++) {
        let h = (d + u / 5) * Zs / 2, [p, m] = e(l + Pe(h) * r, i + Me(h) * r);
        d || u ? a.lineTo(p, m) : a.moveTo(p, m);
      }
    }), a.closePath(), a;
  }
  function bo(e, t) {
    let o = (s) => (n, r) => mt(t.f + r, s + t.up, n, t.yaw);
    e.fillStyle = I.slate, e.fill(In(o(0), -lt, lt, 0, Hn, 6)), e.fillStyle = I.steel, e.fill(In(o(3), -lt, lt, 0, Hn, 6)), e.fillStyle = I.slate;
    for (let s = 0; s < 3; s++) e.fill(In(o(3.2), 7 - lt, lt - 7, 10 + s * 12, 19 + s * 12, 2));
  }
  function wo(e, t) {
    let o = f(Zs, 1.32, t.open), s = (n, r) => mt(t.f + Hn + Pe(o) * r, t.up + 3 + Me(o) * r + (1 - t.open) * 2, n, t.yaw);
    e.fillStyle = I.silver, e.fill(In(s, -lt, lt, 0, 68, 8)), e.fillStyle = I.eye, e.fill(In(s, -7.5, 7.5, 29.5, 44.5, 7.5));
  }
  function nn(e, t, o, s) {
    if (o < 0.01) return;
    let n = e.getTransform().a;
    e.save(), e.globalAlpha *= o * (s ? 0.55 : 0.17), e.shadowColor = s ? I.fur : I.shadow, e.shadowBlur = 10 * n, e.shadowOffsetX = 6e3, e.translate(-6e3 / n, 0), e.fillStyle = I.fur, e.fill(t), e.restore();
  }
  let headHit
  function It(e, t, o) {
    const seat=Seat.accepts(t,o)
    ;[t,o]=Flow.face(e,t,o,true,seat)
    if(seat)t=Seat.pose(t,o)
    let s = ca(t, o), { legs: n } = s, r = (S) => [...s.flat(S), S[3]], a = (S) => S.map(r);
    e.save(), e.lineJoin = e.lineCap = "round";
    let c = 0, l = 0, i = 0;
    if(!seat){
      Flow.head(e,s.flat(s.centre),false,!o.headOnly)
      // Report the currently visible ear tips, including lean and transitions.
      const world=e.getTransform(),scale=e.canvas.width/286
      const track=pt=>{
        const [x,y]=s.flat(pt),point=world.transformPoint({x,y})
        return [(point.x-e.canvas.width/2)/scale,(point.y-e.canvas.height/2)/scale]
      }
      const [earL,earR]=s.ears.map(ear=>track(ear.at(-1))).sort((a,b)=>a[0]-b[0])
      headHit={head:track(s.centre),earL,earR,full:false}
    }
    for (let S of [s.headDir(33, 0, 0), s.headDir(0, 23, 0), s.headDir(0, 0, 19)]) {
      let X = S[0], O = S[2] * De - S[1] * st;
      c += X * X, l += O * O, i += X * O;
    }
    let [d, u] = s.flat(s.onHead(0, 1, 0)), h = Math.hypot((c - l) / 2, i), p = { x: d, y: u, angle: 0.5 * Math.atan2(2 * i, c - l), a: Math.sqrt((c + l) / 2 + h) + 34, b: Math.sqrt(Math.max(0, (c + l) / 2 - h)) + 34 }, m = s.ears.map((S) => {
      let [X, O, x, A] = a(S);
      return [[X, O, A], [X, x, A], [x, O, A]];
    }), b = s.ears.map((S) => {
      let [X, O, x, A] = a(S), re = new Path2D();
      return Fe(re, [[A[0], A[1], 13], [f((X[0] + O[0] + x[0]) / 3, A[0], 0.42), f((X[1] + O[1] + x[1]) / 3, A[1], 0.42), 15]]), re;
    }), k = [b[1], b[0]];
    if (o.headOnly) {
      let { head: S } = Ks(p, m, [], []);
      return o.behind?.(s), rimColour() && Js(e, S, true), e.fillStyle = pelt?.fur || I.fur, e.fill(S), Qs(e, s, t, o, S), o.worn?.(s), e.restore(), { head: S, ears: k };
    }
    if(seat){
      const head=Ks(p,m,[],[]).head, plane=draw=>o.laptop?()=>{e.save();o.mask?.();draw(e,o.laptop);e.restore()}:null
      o.behind?.(s)
      const result=Seat.draw(e,{p:t,o,edge:o.dark?2.8:0,pr:s.flat,head,face:()=>Qs(e,s,t,o,head),center:s.centre,hip:s.spine[0],chest:s.spine[4],legs:n,tip:s.tail.at(-1),lift:s.lift,
       bmode:true,base:plane(bo),lid:plane(wo),mits:()=>o.round?.(s)})
      if(o.worn&&One.position){
        const [x,y]=s.flat(s.centre),pt=One.position.head
        e.translate(pt[0]-x,pt[1]-y)
      }
      o.worn?.(s);e.restore()
      return {head,ears:k,...result}
    }
    let v = Rn(a(s.tail), 2), w = a(s.spine), g = { fl: Rn(a([n.fl.top, n.fl.mid, n.fl.paw, n.fl.toe]), 3), fr: Rn(a([n.fr.top, n.fr.mid, n.fr.paw, n.fr.toe]), 3), bl: Rn(a([n.bl.top, n.bl.mid, n.bl.paw, n.bl.toe]), 3), br: Rn(a([n.br.top, n.br.mid, n.br.paw, n.br.toe]), 3) }, { head: P, whole: C } = Ks(p, m, w, [...gt.map((S) => ({ chain: g[S], blend: 9 })), { chain: v, blend: 11 }]), T = ot(v), F = ot(w), M = { fl: ot(g.fl), fr: ot(g.fr), bl: ot(g.bl), br: ot(g.br) };
    if (o.shade > 0.01) {
      let S = new Path2D(), X = (x) => {
        let A = Math.max(0, x[1] + s.lift);
        return [x[0] + A * 0.16 + 2, x[2] + A * 0.03 + 2, x[3] * 0.8];
      }, O = [s.spine, s.tail, ...gt.filter((x) => n[x].up < 0.8).map((x) => [n[x].top, n[x].mid, n[x].paw, n[x].toe])];
      for (let x of O) for (let A = 1; A < x.length; A++) Fe(S, [X(x[A - 1]), X(x[A])], De, 18);
      if (Fe(S, [X([...s.centre, 58])], De), o.laptop && o.laptop.up > -4) {
        let { yaw: x, f: A } = o.laptop;
        Fe(S, [[2, -lt], [2, lt], [Hn, lt], [Hn, -lt]].map(([re, he]) => {
          let [G, le] = mt(A + re, 0, he, x);
          return [G + 3, le / De + 3, 5];
        }), De);
      }
      nn(e, S, o.shade, o.dark);
    }
    if(!o.laptop&&!o.paired&&Flow.stride(e,C,s.flat(s.centre),rimWidth(o.dark?mo:0,mo*.76),pelt?.body.torso||I.fur)){
      rimColour() && Js(e,P,false)
      e.fillStyle=pelt?.fur||I.fur;e.fill(P);Qs(e,s,t,o,P);e.restore()
      return {head:P,ears:k,tail:T,body:F}
    }
    o.behind?.(s), rimColour() && Js(e, C, o.paired), e.fillStyle = pelt?.body.torso || I.fur, e.fill(C);
    const skin=pelt&&Rig.dress(e,{tail:T,torso:F,legs:M,head:P,tip:s.flat(s.tail.at(-1)),back:s.flat(s.tail.at(-4)),hip:s.flat(s.spine[0]),chest:s.flat(s.spine[4]),toes:Object.fromEntries(gt.map(k=>[k,s.flat(n[k].toe)]))});
    let B = (S, X, O) => {
      e.save();
      let x = new Path2D();
      for (let A of X) x.addPath(A);
      e.clip(x), e.lineWidth = 2.2, e.strokeStyle = O, e.stroke(S), e.restore(), skin ? skin(S) : (e.fillStyle = I.fur, e.fill(S));
    }, z = (S, X, O) => {
      let x = e.createLinearGradient(...s.flat(S), ...s.flat(X));
      for (let [A, re] of O) x.addColorStop(A, (pelt?.line || I.seam) + re);
      return x;
    }, H = (S) => n[S].up > 0.4 ? z(n[S].toe, n[S].top, [[0, "ff"], [0.7, "cc"], [1, "00"]]) : z(n[S].toe, n[S].top, [[0, "ff"], [0.42, "66"], [0.75, "00"]]), U = (S) => () => {
      e.save(), e.clip(C), S(), e.restore();
    }, ne = [], oe = s.depth(s.centre);
    ne.push({ z: s.depth(s.tail[9]), draw: U(() => B(T, [F, P, M.bl, M.br], z(s.tail[0], s.tail[7], [[0, "00"], [0.35, "00"], [1, "ff"]]))) }), ne.push({ z: oe + 14, draw: U(() => {
      B(P, [F, T, M.fl, M.fr, M.bl, M.br], pelt?.line || I.seam), Qs(e, s, t, o, P);
    }) });
    let Q = (S) => s.depth(n[S].toe) - 40, Z = ["fl", "fr"].slice().sort((S, X) => Q(S) - Q(X));
    for (let S of Z) {
      let { toe: X, mid: O, up: x } = n[S];
      ne.push({ z: o.paired && !t.cover ? oe+10 : x > 0.35 ? oe + 14 + (X[2] + O[2]) / 2 - s.centre[2] : Q(S), draw: U(() => {
        t.cover > 0.1 && x > 0.8 && !o.paired ? ha(e, s, M[S], n[S], t.cover, skin) : x < 0.1 ? B(M[S], [F, M[Z[0]], M.bl, M.br], H(S)) : x > 0.35 ? B(M[S], [F, P], H(S)) : skin && skin(M[S]);
      }) });
    }
    if (o.paired) ne.push({z:1000, draw:()=>o.round(s)});
    if (o.laptop) {
      let S = o.laptop, X = o.paired? -1:Math.min(Q("fl"), Q("fr")), O = (x) => () => {
        e.save(), o.mask?.(), x(), e.restore();
      };
      ne.push({ z: X - 0.02, draw: O(() => bo(e, S)) }), ne.push({ z: S.open > 0.2 ? 1 / 0 : X - 0.01, draw: O(() => wo(e, S)) });
    }
    ne.sort((S, X) => S.z - X.z);
    for (let S of ne) S.draw();
    o.worn?.(s), e.restore();
    let fe = new Path2D();
    for (let S of [F, M.fl, M.fr, M.bl, M.br]) fe.addPath(S);
    return { head: P, ears: k, tail: T, body: fe };
  }
  function Js(e, t, pair) {
    e.strokeStyle = rimColour(), e.lineWidth = (pair ? 5.15 : mo * 2) * .76, e.stroke(t);
  }
  function ha(e, t, o, s, n, skin) {
    let [r, a] = t.flat(s.toe), [c, l] = t.flat(s.top), i = s.toe[3], d = Math.hypot(r - c, a - l - 14) || 1, u = (r - c) / d, h = (a - l - 14) / d, p = Math.max(d, i * 0.7), m = e.createLinearGradient(r + u * i, a + h * i, r - u * p, a - h * p);
    let seam = pelt?.line || I.seam;
    m.addColorStop(0, seam), m.addColorStop(0.5, seam), m.addColorStop(0.97, seam + "00");
    let b = R((n - 0.1) * 2.5);
    e.save(), e.globalAlpha *= b, e.lineWidth = 4, e.strokeStyle = m, e.stroke(o), e.restore(), skin ? skin(o) : (e.fillStyle = I.fur, e.fill(o)), e.save(), e.globalAlpha *= b * y(-h, 0.45, 0.85), e.strokeStyle = pelt?.toe || I.toe, e.lineWidth = 2.4;
    for (let k of [-0.34, 0.34]) {
      let v = r - h * k * i, w = a + u * k * i;
      e.beginPath(), e.moveTo(v + u * i * 0.92, w + h * i * 0.92), e.lineTo(v + u * i * 0.42, w + h * i * 0.42), e.stroke();
    }
    e.restore();
  }
  function Qs(e, t, o, s, n) {
    Flow.outline(e,n)
    if(One.clip)n=One.clip
    let l = (i, d) => {
      if(One.project){const [x,y,seen]=One.project(i,d);return {x,y,seen}}
      let u = 53 * Math.sqrt(Math.max(0, 1 - (i / 67) ** 2 - (d / 57) ** 2)), h = t.headDir(i / 67 / 67, d / 57 / 57, u / 53 / 53), p = (h[1] * De + h[2] * st) / Math.hypot(...h), [m, b] = t.flat(t.onHead(i, d, u));
      if (p < 0) {
        let [k, v] = t.flat(t.centre);
        m -= (m - k) * p * 1.6, b -= (b - v) * p * 1.6;
      }
      return { x: m, y: b, seen: p };
    };
    if(pelt&&!One.project)paintMarks(e,pelt,{pos:(i,d)=>{const p=l(i,d);return [p.x,p.y,p.seen]},clip:n,ears:Rig.earRoots(t.ears.map(ear=>ear.map(t.flat)))});
    if(s.deferEyes)s.deferEyes(drawEyes,s.face)
    else drawEyes(s.face)
    function drawEyes(eyes, px=s.px, py=s.py){
      e.save();e.clip(n);e.strokeStyle = eyeInk;eyes.forEach((i, d) => {
        let u = (d ? 1 : -1) * i.gap + px * 5.5, h = py * 5 - 4 + i.drop, p = l(u, h);
        if (p.seen < -0.12) return;
        let m = l(u - 5, h), b = l(u + 5, h), k = l(u, h - 5), v = l(u, h + 5), w = Math.max(Math.min(i.h, 7.5), i.h * s.lid), g = i.curve * f(0.1, 1, s.lid), P = Math.abs(i.w - w) / 2;
        if (e.save(), e.transform((b.x - m.x) / 10, (b.y - m.y) / 10, (v.x - k.x) / 10, (v.y - k.y) / 10, p.x, p.y), e.rotate(i.tilt), e.lineWidth = Math.min(i.w, w), e.beginPath(), i.w < w) e.moveTo(0, -P), e.lineTo(0, P + 0.01);
        else for (let C = 0; C <= 20; C++) {
          let T = C / 10 - 1, F = (Pe(T * 1.2) - Pe(1.2)) / (1 - Pe(1.2)), M = f(Me(T * 1.2) / Me(1.2), T, i.corner) * P, B = g * (f(F, 1 - Math.abs(T), i.corner) - 0.42);
          C ? e.lineTo(M + 1e-3, B) : e.moveTo(M, B);
        }
        e.stroke(), e.restore();
      })
      e.restore();
    }
  }
  var { sin: Ae, cos: or, max: os, abs: On, PI: Ht } = Math, ss = 1.02, ir = 1, $n = { yaw: 0.6, f: 42 };
  function sr(e, t) {
    let o = $n.yaw - ir;
    return [e * or(o) - t * Ae(o), e * Ae(o) + t * or(o)];
  }
  var rr = { work: ir, call: 1, panel: 1, ask: 1, sleep: 0.6, pounce: 0.6, startle: 0.6, confuse: 0.6, shy: 1.2, hop: 0.95, dive: 0.5 }, wa = { sit: 0.34, sleep: 0.34, confuse: 0.3, sad: 0.34, work: 0.3, call: 0.3, panel: 0.3, ask: 0.28, shy: 0.24, pet: 0.3, startle: 0.07, dive: 0.09, pop: 0.14, walk: 0.12, stand: 0.18, wake: 0.14 }, ya = { work: "desk", call: "sit", panel: "ask", hop: "done", pet: "excited", sad: "shy", confuse: "ask", dive: "excited", pop: "excited", peek: "sit" }, ka = /* @__PURE__ */ new Set(["stand", "walk", "pounce", "startle", "wake", "pop"]), va = 1.9, ar = 0.48, rs = 2.6, ga = 2.45;
  function on() {
    return { time: -1 / 0, act: "sit", clock: 0, side: 1, yaw: ss, spin: 0, look: 0.23, nod: 0, think: 0, drag: 0, stride: 0, track: 0, reacted: 1 / 0, cheer: false, shown: null, speed: null, from: null, tail: tn() };
  }
  function ko(e) {
    if (!e.lid) return e;
    let t = e.thinking && !e.wait, [o, s] = t ? [-0.38, -0.79] : [0.5, 0.59], n = y(e.lid, 0.5, 1) * R(2 * e.tool * j(e.toolTime % 4.6, 0, 0.34, 1.24, 1.55)), r = e.toolTime < 4.6, a = r ? 0 : n, c = r ? 0.5 * n : n, l = t ? 0 : 0.38 * e.check * (1 - n) * (1 - e.scan) * (1 - e.paper), i = f(e.turn, o, c) + l;
    return { ...e, turn: i, x: f(e.x, o, a) + l, y: f(e.y, s, a), pitch: f(e.pitch, s, c), roll: e.roll + 0.12 * (i - e.turn) };
  }
  function vo(e, t, o) {
    if (!t.full) return Object.assign(e, on(), { time: t.t }), Aa(t, o);
    let s = t.t - e.time, n = !e.shown || !(s >= 0 && s < 0.5);
    n && Object.assign(e, on(), { time: t.t, track: t.q });
    let r = n ? 0 : s;
    e.time = t.t, t.mood === "joy" && !t.headset && e.act !== "hop" && !n && (e.cheer = true), (t.typing || t.headset || t.sliders || t.wait || t.mood === "sad" || t.q > e.track) && (e.cheer = false), e.track = t.q;
    let a = xa(e, t, o), c = a !== e.act, l = e.act;
    e.clock = c ? 0 : e.clock + r, e.act = a, e.reacted = t.reactionTime, a === "pop" && o.emerge > 0 && (e.clock = Math.asin(R(o.leap)) / Ht * 0.44), a === "hop" && (e.cheer = false);
    let i = e.side;
    a === "work" || a === "call" || a === "panel" || a === "ask" ? e.side = 1 : a === "walk" && On(o.facing) > 0.3 && (e.side = o.facing > 0 ? 1 : -1), e.think = f(e.think, Number(t.thinking && !t.wait) * t.lid, n ? 1 : 1 - Math.exp(-r * 9)), a === "walk" && c && (e.stride = Ca(e.shown, o.phase));
    let d = Ma(a, e, t, o), u = d.pose;
    a !== "walk" && e.side < 0 && (u = Sn(u));
    let h = c && (l === "dive" && (e.shown?.lift ?? 0) < -60 || l === "peek" && a !== "pop"), p = a === "walk" ? Ht / 2 - R(o.facing, -1, 1) * (Ht / 2 - 0.3) : a === "peek" ? Ht / 2 - e.side * 0.16 - 0.3 * t.turn : e.side > 0 ? rr[a] ?? ss : Ht - (rr[a] ?? ss);
    (n || h || c && a === "pop") && (e.yaw = p, e.spin = 0), h && (e.from = e.speed = null, e.shown = null, e.tail = tn());
    let m = R(p - e.yaw, -1, 1);
    Ta(e, p, a === "walk" || a === "dive" ? 16 : 11, r);
    let b = e.yaw + d.sway, k = a === "dive" || a === "peek" || a === "sleep" || a === "wake", v = k ? 0 : R(0.42 * R(Ht / 2 - b, -1, 1) - (0.5 - 0.25 * t.work) * t.turn + 0.5 * m + 0.7 * e.side * o.lookBack, -1.1, 1.1), w = k ? 0 : -0.2 * t.pitch;
    if (e.look = f(e.look, v, n || h ? 1 : 1 - Math.exp(-r * 15)), e.nod = f(e.nod, w, n || h ? 1 : 1 - Math.exp(-r * 12)), k || (u = ee(u, { hl: a === "confuse" || a === "shy" ? 0 : -0.8 * t.roll, earR: 1.2 * t.left, earL: 1.2 * t.right, ku: 5 * t.alert, cu: 3 * t.alert })), a === "stand" || a === "walk") {
      e.drag = f(e.drag, o.speed, 1 - Math.exp(-r * 7));
      let g = 11 * Math.tanh((e.drag - o.speed) * 1.5);
      u = ee(u, { hf: g * 0.3, cf: g * 0.65, kf: g * 1.1, ku: -On(g) * 0.25, hp: g * 0.011 });
    } else e.drag = 0;
    if (a === "stand" && On(e.spin) > 0.3) {
      let g = 9 * R((On(e.spin) - 0.3) / 1.2), P = Ae(e.yaw * 9), C = g * os(0, P), T = g * os(0, -P);
      u = ee(u, { flu: C, bru: C, fru: T, blu: T });
    }
    return u = Fa(e, u, !h && (c || i !== e.side), wa[a] ?? 0.15, r), { pose: u, yaw: b, pitch: d.pitch, lookYaw: e.look, lookPitch: e.nod, tuck: d.tuck, tail: bn(e.tail, r, u, b, ya[a] ?? a) };
  }
  function xa(e, t, o) {
    let s = t.reactionTime, n = (a, c) => e.act === a && e.clock < c, r = (a, c) => e.act === a && s >= e.reacted && s < c;
    return o.peek > 0 ? "peek" : o.dive > 0 ? "dive" : o.emerge > 0 || n("pop", Jo) && (o.lookBack > 0 || o.leap > 0 || o.landing > 0) ? "pop" : t.q ? "work" : t.headset ? "call" : t.sliders ? "panel" : t.wait || t.knock ? "ask" : o.speed > (e.act === "walk" ? 0.03 : 0.06) ? "walk" : e.cheer || n("hop", _o) ? "hop" : t.mood === "excited" && s < 0.4 || r("pounce", fo) ? "pounce" : t.mood === "surprise" && s < 0.4 || r("startle", va) ? "startle" : t.shy ? "shy" : t.mood === "sad" ? "sad" : t.mood === "confused" ? "confuse" : t.pet || t.mood === "tickle" ? "pet" : t.mood === "sleep" ? "sleep" : e.act === "sleep" || n("wake", Dn) ? "wake" : ka.has(e.act) && !(e.act === "stand" && e.clock > 1.1) ? "stand" : t.idle > rs && t.idle < rs + ga ? "lick" : "sit";
  }
  function Ma(e, t, o, s) {
    let n = (a) => ({ pose: a, pitch: 0, sway: 0, tuck: 0 }), { t: r } = o;
    switch (e) {
      case "peek":
        return { ...n(K(D.sit, { kf: 0, lift: -235 + (142 + 2.5 * Ae(r * 3)) * s.peek, earL: Ae(r * 1.7) > 0.93 ? 0.3 : 0 })), tuck: 1 };
      case "dive": {
        let a = Vs(s.dive), c = j(s.dive, 0.13, 0.3, 0.55, 0.78);
        return { ...n(ee(a.pose, { tl: -0.28 * c, tk: 0.8 * c, lift: -14 * c })), pitch: a.pitch };
      }
      case "pop":
        return { ...n(ee(Us(t.clock), { tk: -1.1 * (1 - y(t.clock, 0.3, 0.7)) })), tuck: 1 - y(t.clock, 0.1, 0.3) };
      case "walk":
        return n(Zt((s.phase + t.stride) % 1, false, 1));
      case "pounce": {
        let a = Ws(o.reactionTime), c = -0.8 * j(o.reactionTime, 0.1, 0.3, 0.85, fo);
        return { ...n(ee(a.pose, { tk: c })), sway: a.yaw };
      }
      case "startle":
        return n(po(o.reactionTime));
      case "hop":
        return n(Gs(t.clock));
      case "wake":
        return n(Ie(Ie(D.loaf, D.sleep, ar), ho(t.clock), y(t.clock, 0, 0.35)));
      case "sleep": {
        let a = t.clock;
        return n(Ie(Ie(D.sit, D.loaf, y(a, 0, 0.45)), uo(a), ar * y(a, 0.5, 1.05)));
      }
      case "lick":
        return n($s(o.idle - rs));
      case "shy":
        return n($e(Ie(D.sit, Ko(o.peek), y(o.shy * 1.4)), r, 0.7));
      case "sad":
        return n($e(Ie(D.sit, K(D.sit, { ear: 0.45, ku: 104, kf: 32, cu: 61, hp: -0.24, tp: 3.5, tl: 1.2 }), o.reaction), r, 0.6));
      case "confuse":
        return n($e(K(D.sit, { hl: -0.27, hp: 0.05, hy: 0.12, kf: 32, earL: 0.42, tq: 1, ty: 0, tw: 0, tl: 1.3, tr: 0.72 }), r));
      case "pet":
        return n($e(ee(D.sit, { ku: -4 * o.pet, kf: 3 * o.pet, hp: 0.1 * o.pet }), r, 1.2));
      case "work":
        return n(Pa(t, o));
      case "call": {
        let a = o.call === "speaking" ? Ae(r * 5.2) : 0;
        return n($e(K(D.sit, { ku: 120 + 1.6 * a, cu: 68, hp: 0.05 + 0.03 * a }), r, 0.8));
      }
      case "panel":
        return n($e(Bn(D.sit, "fl", o.sliders, 52, 44 + 3 * Ae(r * 6), -52 - 8 * Ae(r * 3)), r, 0.8));
      case "ask":
        return n($e(lr(K(D.sit, { ku: 121, cu: 69, hp: 0.06, hl: 0.14 * (1 - o.knock) * y(Ae(r * 0.9)) }), o), r, 0.8));
      case "stand":
        return n($e(K(D.stand, { hl: 0.03 * Ae(r * 0.8), earR: r % 4 > 2.6 && r % 4 < 2.8 ? 0.35 : 0 }), r));
      default:
        return n($e(ee(D.sit, { earL: r % 4 > 1.5 && r % 4 < 1.68 ? 0.35 : 0, hl: 0.06 * Ae(r * 0.9), hy: 0.1 * Ae(r * 0.5), cf: 1.5 * Ae(r * 0.5), tk: 0.3 * Ae(r * 1.1) }), r, 1.3));
    }
  }
  function Pa(e, t) {
    let { q: o, reach: s, rise: n, lid: r, t: a } = t, c = Ae(Ht * r), l = (P) => t.typing * os(0, Ae((a * 3.2 + P) * N)), i = l(0), d = l(0.5), u = y(o, 0.25, 0.6), [h, p] = sr(f(62, 59, r) - 6 * d, f(24, 42, r) - 10 * d), [m, b] = sr(f(62, 64, r) - 6 * i, f(-16, -8, r)), k = f(f(12, 17, n) - 10 * s * (1 - n), 14, r) + 30 * c, v = t.mood === "sad" ? t.reaction : 0, w = K(D.sit, { cf: 17 + 8 * s, cu: 62 - 8 * s, kf: 27 + 14 * s, ku: 111 - 14 * s + 5 * t.check - 9 * v, hp: -0.08 - 0.12 * s + 0.12 * Math.max(e.think, t.check) - 0.16 * v, hl: 0.02 * Ae(a * 1.3) + 0.2 * e.think, earL: 0.3 * e.think, ear: 0.4 * v + (t.mood === "nervous" ? 0.2 : 0), flf: f(26, m, u) + 20 * c, flr: f(-13, b, u), flu: k + 3 * i, frf: f(26, h, u) + 20 * c, frr: f(13, p, u), fru: k + 3 * d, tk: 0.22 * Ae(a * 1.1) }), g = Ie(D.sit, w, y(o, 0, 0.5));
    return t.scan && (g = Bn(g, t.scanSide > 0 ? "fl" : "fr", t.scan, 58, 42, t.scanSide > 0 ? -50 : 50)), g = lr(g, t), $e(t.shy ? Ie(g, K(Ko(t.peek), { hf: g.hf, hu: g.hu, flf: g.flf, flu: g.flu, flr: g.flr }), y(t.shy)) : g, a, 0.8);
  }
  var Yn = { f: 30, r: 50 };
  function lr(e, t) {
    return t.knock ? ee(Bn(e, "fr", t.knock, Yn.f, 6, Yn.r), { tl: -0.16 * t.knock }) : t.paper ? Bn(e, "fr", t.paper, 30, 58 - 2 * Ae(6 * t.t), 74) : e;
  }
  function Ca(e, t) {
    if (!e) return 0;
    let o = 0, s = 1 / 0;
    for (let n = 0; n < 24; n++) {
      let r = Zt(n / 24, false, 1), a = 0;
      for (let c of gt) {
        let l = `${c}f`, i = `${c}u`;
        a += (r[l] - e[l]) ** 2 + 2 * (r[i] - e[i]) ** 2;
      }
      a < s && (s = a, o = n / 24);
    }
    return (o - t + 1) % 1;
  }
  function Ta(e, t, o, s) {
    let n = s / 4;
    for (let r = 0; r < 4; r++) e.spin = (e.spin + o * o * n * (t - e.yaw)) / (1 + o * n) ** 2, e.yaw += e.spin * n;
  }
  function Fa(e, t, o, s, n) {
    let { shown: r, speed: a } = e;
    if (o && r) {
      let l = 6.2 / s, i = { ...t }, d = { ...t };
      for (let u of pt) {
        let h = r[u] - t[u], p = a?.[u] ?? 0, m = On(h) * l * (h * p > 0 ? 0.45 : 1);
        i[u] = h, d[u] = R(p, -m, m) + l * h;
      }
      e.from = { time: 0, duration: s, gap: i, push: d };
    }
    let c = { ...t };
    if (e.from) {
      let { gap: l, push: i } = e.from;
      e.from.time += n;
      let { time: d } = e.from, u = Math.exp(-6.2 / e.from.duration * d);
      for (let h of pt) c[h] += (l[h] + i[h] * d) * u;
      d > e.from.duration * 2 && (e.from = null);
    }
    if (!r) e.speed = null;
    else if (n > 0) {
      let l = { ...c };
      for (let i of pt) l[i] = (c[i] - r[i]) / n;
      e.speed = l;
    }
    return e.shown = c, c;
  }
  function Aa(e, t) {
    let o = f(e.turn, t.facing, 0.72 * t.speed) + 0.32 * t.peek * Ae(e.t * 7) - 0.36 * t.lookBack, s = K(D.sit, { hl: -e.roll, earR: 1.2 * e.left, earL: 1.2 * e.right });
    return { pose: s, yaw: f(Ht / 2 - 0.12, 0.98, e.work) - 0.5 * o, pitch: 0, lookYaw: 0, lookPitch: -0.26 * e.pitch - 0.05 * e.work, tail: Ln(s), tuck: 0 };
  }
  var { sin: ct, cos: as, PI: go } = Math;
  function qt(e, t, o, s, n, r) {
    s <= 0 || n <= 0 || (e.fillStyle = r, e.beginPath(), e.ellipse(t, o, s, n, 0, 0, N), e.fill());
  }
  function bt(e, t, o, s, n, r, a) {
    e.fillStyle = a, e.beginPath(), e.roundRect(t, o, s, n, r), e.fill();
  }
  function Gn(e, t, ...o) {
    let s = new Path2D();
    Fe(s, o, 1, 52), e.fillStyle = t, e.fill(s);
  }
  function xo(e, t, o, s, n) {
    let r = e.createLinearGradient(0, t, 0, o);
    return r.addColorStop(0, s), r.addColorStop(1, n), r;
  }
  function Mo(e, t, o) {
    let s = e.getTransform().a;
    e.save(), e.shadowColor = t, e.shadowBlur = 9 * s, e.shadowOffsetY = 4 * s, o(), e.restore();
  }
  function us(e, t, o, s = pelt?.line || I.seam, x, y) {
    e.save(), e.lineJoin = "round", e.globalCompositeOperation = "source-atop", e.strokeStyle = s, e.lineWidth = 3.8, e.stroke(t), e.globalCompositeOperation = "source-over", e.fillStyle = !pelt ? I.fur : x == null ? pelt.body.mitt : legPaint(e, pelt, "left", [x, y], 20), e.fill(t), rimColour() && (e.globalCompositeOperation = "destination-over", e.strokeStyle = rimColour(), e.lineWidth = mo * (o ? 2 : 1.5), e.stroke(t)), e.restore();
  }
  function hs(e, t, o, s = 1) {
    e.save(), e.lineCap = "round", e.strokeStyle = pelt?.toe || I.toe, e.lineWidth = 2.4;
    for (let n of [-5.4, 5.4]) e.beginPath(), e.moveTo(t + n, o + s * 6.5), e.lineTo(t + n * 1.08, o + s * 13.3), e.stroke();
    e.restore();
  }
  function sn(e, t, o, s, n, r = 0) {if(s<.05)return;return Flow.item(e,'palm',t,o,()=>snArt(e,t,o,s,n,r),false,true)}
function snArt(e, t, o, s, n, r = 0) {
    if (s < 0.05) return;
    e.save(), e.translate(t, o), e.rotate(r), e.scale(s, s);
    let a = new Path2D();
    Fe(a, [[0, 0, 18]], 0.93, 48), us(e, a, n, xo(e, -17, 5, (pelt?.line || I.seam) + "59", pelt?.line || I.seam)), hs(e, 0, 0), e.restore();
  }
  var ur = (e, t) => Math.min(1, e / 24, t / 9);
  function jt(e, t, o, s, n, r, a = false) {if(s<1||n<1)return;return Flow.item(e,'hatch'+a,t,o,()=>jtArt(e,t,o,s,n,r,a),true)}
function jtArt(e, t, o, s, n, r, a = false) {
    if (s < 1 || n < 1) return;
    let c = ur(s, n), l = c * (4.5 + 0.4 * ct(r * 3)), i = [s + l, n + l * 0.85], d = [s - 4 * c, n - 3 * c];
    if (!a) {
      qt(e, t, o, i[0], i[1], I.eye), qt(e, t, o, d[0], d[1], I.portal);
      return;
    }
    e.fillStyle = I.eye, e.beginPath(), e.ellipse(t, o, i[0], i[1], 0, 0, go), e.ellipse(t, o, d[0], d[1], 0, go, 0, true), e.closePath(), e.fill();
  }
  function Wn(e, t, o, s, n) {
    let r = ur(s, n), a = Math.max(0.01, s - 4 * r), c = Math.max(0.01, n - 3 * r);
    e.beginPath(), e.moveTo(t + a, o), e.ellipse(t, o, a, c, 0, 0, go), e.lineTo(t - 4e3, o), e.lineTo(t - 4e3, o - 4e3), e.lineTo(t + 4e3, o - 4e3), e.lineTo(t + 4e3, o), e.closePath(), e.clip();
  }
  function is(e, t, o, s, n, r, a) {
    s < 1 || n < 1 || (jt(e, t, o, s, n, r), e.save(), Wn(e, t, o, s, n), a(), e.restore(), jt(e, t, o, s, n, r, true));
  }
  function Ea(e) {
    Mo(e, "#3A57A070", () => Gn(e, xo(e, -38, 38, "#F6F9FF", "#CDDCFF"), [-24, -32, 6], [13, -36, 2], [28, -21, 2], [24, 32, 6], [-24, 32, 6])), Gn(e, "#93B4FF", [13, -36, 2], [28, -21, 2], [15.5, -23.5, 4.5]), bt(e, -19, -24, 25, 9.5, 4.75, I.eye), bt(e, -19, -5, 37, 6, 3, "#A3BAEC"), bt(e, -19, 8, 22, 6, 3, "#A3BAEC"), qt(e, 13, 10.5, 5.5, 5.5, I.sun);
  }
  function cr(e, t) {
    Mo(e, "#A8641F60", () => {
      let o = new Path2D();
      Fe(o, [[-15, -11, 19], [15, -11, 19], [15, 9, 19], [-15, 9, 19]], 1, 60), Fe(o, [[-10, 20, 4], [7, 20, 4], [3, 36, 2]], 1, 60), e.fillStyle = xo(e, -30, 36, "#FFE6AE", "#FFC466"), e.fill(o);
    }), bt(e, -20, -18, 40, 6.5, 3.25, "#D08A35"), bt(e, -26, -3, 23, 17, 8.5, "#FFF9EC"), bt(e, 2 + t, -3 + t, 24 - 2 * t, 17 - 2 * t, 8.5 - t, I.eye);
  }
  function hr(e,t,o){
    if(t.knock||t.paper)Flow.item(e,t.knock?'stamp':'give',-137,64,()=>present(e,t,o))
  }
  function present(e, t, o) {
    let s = t.knock > 0;
    if (s && !t.full) {
      let h = t.knock, p = 0.5 + 0.5 * ct(15 * t.t);
      e.save(), e.translate(-136 + 12 * (1 - h), 16 + 36 * (1 - h)), e.scale(h, h), e.rotate(-0.1 - 0.02 * p), cr(e, p), sn(e, 20, 34 - 12 * p, 0.92, o, 0.27), e.restore();
      return;
    }
    let n = s ? t.knock : t.paper;
    if (!n) return;
    let r = y(n, 0, 0.26), a = y(n, 0.22, 1), c = ct(t.t * (s ? 15 : 8)) * a, [l, i, d, u] = s ? [-172, 95, 40, 15] : t.full ? [-134, 95, 38, 15] : [-140, 71, 38, 15];
    is(e, l, i, d * r, u * r, t.t, () => {
      let h = l + (s ? -2 : 0) + 3 * c, p = i + f(96, -24, a);
      e.save(), e.translate(h + 2, p - (s ? 42 : 34)), e.rotate(a * (s ? -0.05 + 0.03 * c : 0.08 + 0.04 * c)), s ? cr(e, 0.5 + 0.5 * c) : Ea(e), e.restore(), us(e, ot([[l - 2, i + 118, 12.5], [l - 4, f(i + 60, p, 0.5), 12.5], [h, p, 16]]), o, undefined, h, p), hs(e, h, p, -1);
    });
  }
  function Ba(e) {
    for (let t of [-1, 1]) Gn(e, I.coral, [t * 11, 1, 3.5], [t * 5, 3, 3], [0, 19, 3.5]);
    Gn(e, I.coral, [9, 29, 3], [17, 25, 2.5], [10, 38, 3]), Gn(e, xo(e, 14, 58, "#FF9466", "#FFC777"), [0, 21, 6], [0, 35, 13], [0, 49, 6]), qt(e, -4.5, 45, 2.8, 2.8, I.portal);
  }
  function Sa(e) {
    let t = (o, ...s) => {
      e.fillStyle = o, e.fill(ot(s));
    };
    t("#FF8A75", [0, -30, 2.4], [0, -14, 5], [0, 3, 3.8]), t("#FFE9C9", [0, 13, 6], [0, 18, 7.5]), t(I.eye, [0, 20, 7.8], [1, 26, 5.5], [3.5, 33, 1.6]), t("#F5B94C", [0, 5, 5], [0, 11, 6]);
  }
  function dr(e,t,o){
    if(t.trick&&t.magic)Flow.item(e,'trick'+t.trick,134,70,()=>conjure(e,t,o))
  }
  function conjure(e, t, o) {
    if (!t.trick || !t.magic) return;
    let s = t.trickTime, n = t.magic, r = j(s, 0.17, 0.53, 1.22, 1.57), a = y(r, 0, 0.3), [c, l] = [134, 70];
    if (t.trick === "brush") {
      let P = y(s, 0.43, 0.85), C = y(s, 0.9, 1.25), T = f(f(74, 104, P), c, y(C, 0, 0.5)), F = f(76, 38, P) + 90 * C * C;
      is(e, c, l, 38 * n, 15 * n, s, () => {
        e.save(), e.globalAlpha *= y(n, 0, 0.4), e.translate(T, F), e.rotate(f(1.42, 0.3, P)), Sa(e), e.restore(), sn(e, f(62, T, r), f(48, F - 14, r), 0.9 * a, o, -0.2);
      });
      return;
    }
    let i = t.trick === "fish" ? j(s, 0.51, 0.84, 1.11, 1.37) : 0, d = y(r, 0, 0.6), u = y(r, 0.5, 1) * (1 - i), h = f(62, c, d) - 14 * i, p = f(48, 38, d) + 66 * u - 20 * i;
    if (is(e, c, l, 38 * n, 15 * n, s, () => {
      i > 0 && (e.save(), e.translate(h, p + 6), e.rotate(0.16 * ct(s * 22)), Ba(e), e.restore()), sn(e, h, p, 0.93 * a, o, -0.12);
    }), t.trick === "fish") return;
    let m = j(s, 0.32, 0.56, 1.22, 1.53);
    if (m < 0.03) return;
    let [b, k] = [-26, -106], v = f(b, -5, m), w = f(k, -62 + 5 * ct(15 * s), m), g = y(m, 0, 0.45);
    us(e, ot([[b, k, 9 * g], [f(b, v, 0.4), f(k, w, 0.55), 11 * g], [v, w, 15.5 * g]]), o, undefined, v, w), m > 0.7 && hs(e, v, w), jt(e, b, k, 32 * m, 10 * m, s);
  }
  var Da = [["#2585FF", "#7B68FF", "#12B5D4"], ["#FF6B88", "#FF9F43", "#A06CF5"]], ls = 34, cs = 25;
  function za(e) {
    let [t, o, s] = [ls, cs, 10], n = new Path2D();
    return n.moveTo(s - t, -o), n.quadraticCurveTo(0, e - o, t - s, -o), n.quadraticCurveTo(t, -o, t, s - o), n.lineTo(t, o - s), n.quadraticCurveTo(t, o, t - s, o), n.quadraticCurveTo(0, o + e, s - t, o), n.quadraticCurveTo(-t, o, -t, o - s), n.lineTo(-t, s - o), n.quadraticCurveTo(-t, -o, s - t, -o), n.closePath(), n;
  }
  function La(e, t, o, s) {
    let n = "#FFFFFF";
    if (e.save(), e.globalAlpha *= y(o, 0, 0.08), t === 0) [44, 27, 36].forEach((r, a) => {
      let c = y(o, 0.04 + 0.22 * a, 0.32 + 0.22 * a);
      c > 0.01 && bt(e, -22, -14.5 + 11.5 * a, Math.max(6.5 * Math.min(1, c * 6), r * c), 6.5, 3.25, n);
    });
    else if (t === 1) {
      let r = y(o, 0.3, 0.62), a = 20 * (1 - y(o, 0, 0.36));
      e.clip(s), qt(e, 13, 9 - 16 * r, 7 * r, 7 * r, n), e.globalAlpha *= 0.55, qt(e, 17, 32 + a, 26, 19, n), e.globalAlpha *= 1.6, qt(e, -14, 32 + a, 27, 24, n);
    } else {
      let { globalAlpha: r } = e;
      [13, 21, 31].forEach((a, c) => {
        let l = 0.04 + 0.16 * c, i = f(10, a, y(o, l + 0.04, l + 0.34));
        e.globalAlpha = r * y(o, l, l + 0.08), bt(e, -20 + 15 * c, 16 - i, 10, i, 5, n);
      });
    }
    e.restore();
  }
  function pr(e, t, o) {
    t.beams.forEach((s, n) => {
      if (s < 0.02) return;
      let r = n ? -1 : 1, a = Da[n ? 1 : 0], c = t.t / 4.4 + 0.3 + 0.5 * n, l = Math.floor(c), i = c - l, d = y(i, 0.82, 1), u = t.scanSide === r ? t.scan : 0;
      Flow.item(e,'beam'+n,r*94,0,()=>{
      e.save(), e.globalAlpha *= y(s, 0, 0.5);
      let h = (t.full ? 1 : 0.92) * f(0.5, 1, s);
      e.translate(r * f(n ? 114 : 92, t.full ? 126 : n ? 130 : 120, s), f(n ? -14 : 24, n ? -40 : -31, s) + 1.8 * ct(1.7 * t.t + 2 * n)), e.transform(1, -0.16 * r, 0, 1, 0, 0), e.scale(h, h);
      for (let p = 3; p >= 0; p--) {
        let m = p - d, b = Math.max(0, m), k = Math.max(0, -m), v = Math.min(1, 3 - m) * (1 - k);
        if (v < 0.01) continue;
        let w = a[(l + p) % 3], g = 1 - 0.07 * b + 0.05 * k, P = za(5);
        e.save(), e.globalAlpha *= v, e.translate(r * ((8 + 6 * u) * b + 9 * k + 3 * u), -(6.5 + 3 * u) * b - 17 * k), e.rotate(r * 0.06 * u * b), e.scale(g, g);
        let C = 1 - 0.16 * b, T = (M) => Math.round(255 * M * C).toString(16).padStart(2, "0"), F = e.createLinearGradient(r * ls * 0.7, -cs, -r * ls * 0.5, cs);
        F.addColorStop(0, w + T(o ? 0.88 : 0.8)), F.addColorStop(1, w + T(o ? 0.4 : 0.34)), e.fillStyle = F, p ? e.fill(P) : (Mo(e, w + (o ? "80" : "59"), () => e.fill(P)), La(e, (l + n) % 3, i / 0.82, P)), e.restore();
      }
      e.restore()
      },true);
    });
  }
  function fr(e, t, o) {if(t.sliders<.02)return;return Flow.item(e,'slider',114,49,()=>frArt(e,t,o))}
function frArt(e, t, o) {
    let s = t.sliders;
    if (s < 0.02) return;
    e.save(), e.globalAlpha *= s, e.translate(t.full ? 118 : 114, (t.full ? 61 : 49) + 24 * (1 - s)), e.rotate(-0.07);
    let n = ct(t.t * 3);
    for (let [r, a, c, l] of [[-1, "#CFC6FF", "#7D6BFA", "#5B49D659"], [1, "#B5EBE4", "#1DB9AC", "#0F8C8459"]]) {
      let i = r * 13, d = r * 15 * n, u = 16 * (1 - y(s, r > 0 ? 0.3 : 0, r > 0 ? 1 : 0.7));
      e.save(), e.translate(u, 0), Mo(e, l, () => bt(e, -36, i - 10.5, 72, 21, 10.5, a)), bt(e, -36, i - 10.5, 46.5 + d, 21, 10.5, c), qt(e, d, i, 7.4, 7.4, I.rim), e.restore();
    }
    t.full || t.arm || sn(e, 15 * n, 33, 0.85, o, 0.2), e.restore();
  }
  function ds(e,t,o){
    if(t.headset<.02)return
    const q=o.flat(o.centre)
    Flow.item(e,'callBand',q[0],q[1],()=>band(e,t,o))
  }
  function band(e, t, o) {
    let s = t.headset;
    if (s < 0.02) return;
    let n = 26 * (1 - s), r = (F, M, B) => o.flat(o.onHead(F, M + n, B)), a = (F, M, B) => {
      let z = o.headDir(F, M, B);
      return (z[1] * De + z[2] * st) / Math.hypot(...z);
    }, c = (F, M, B) => {
      e.globalCompositeOperation = B ? "source-over" : "destination-over", e.fillStyle = M, e.fill(F);
    }, [l, i, d] = ["#A9BDFF", "#6C7BF2", "#DDE6FF"], u = t.call === "hover" ? l : t.call === "muted" ? I.coral : t.call === "connecting" ? I.sun : t.call === "speaking" ? I.mint : I.eye, h = t.call === "connecting" ? 0.85 + 0.25 * ct(10 * t.t) : 1;
    e.save(), e.globalAlpha *= s;
    let p = new Path2D(), m = new Path2D(), b;
    for (let F = 0; F <= 22; F++) {
      let M = f(0.08, go - 0.08, F / 22), B = [...r(70 * as(M), 1 + 61 * ct(M), 8), 3.8];
      b && Fe(a(as(M) / 70, ct(M) / 61, 1e-3) > -0.05 ? p : m, [b, B], 1, 18), b = B;
    }
    c(p, l, true), c(m, l, false);
    for (let F of [-1, 1]) {
      let M = a(F, 0, 0) > -0.1, B = (H, U, ne) => {
        for (let oe = 0; oe < 32; oe++) {
          let Q = oe / 32 * N, [Z, fe] = r(F * U, -4 + ne * ct(Q), 5 + ne * as(Q));
          oe ? H.lineTo(Z, fe) : H.moveTo(Z, fe);
        }
        H.closePath();
      }, z = (H, U, ne, oe) => {
        let Q = new Path2D();
        for (let Z = 0; Z <= 5; Z++) B(Q, f(U, ne, Z / 5), oe);
        c(Q, H, M);
      };
      if (z(i, 63, 70, 19.5), z(d, 70, 75.5, 15.5), M) {
        let H = new Path2D();
        B(H, 75.8, 7 * h), c(H, u, true);
      }
    }
    let k = a(0.7, -0.3, 0.5) > -0.1, v = [[72, -18, 10], [67, -32, 27], [53, -40, 42], [38, -40, 49]], w = r(...v[3]), g = new Path2D();
    Fe(g, [[...r(47, -40, 45), 6.2], [...w, 7.4]], 1, 36);
    let P = new Path2D();
    Fe(P, [[...w, 3.8 * h]], 1, 24);
    let T = [[ot(v.map(([F, M, B]) => [...r(F, M, B), 2.6])), l], [g, i], [P, u]];
    for (let [F, M] of k ? T : [...T].reverse()) c(F, M, k);
    if (t.call === "speaking") {
      e.globalCompositeOperation = "source-over";
      let [F, M] = r(77, -4, 5), B = Math.sign(F - o.flat(o.centre)[0]) || -1;
      for (let z = 0; z < 3; z++) {
        let H = 4 + (7 - z) * Math.abs(ct(t.t * 10 + z));
        e.save(), e.globalAlpha *= 1 - 0.24 * z, bt(e, F + B * (26 + z * 9) - 2.75, M - H, 5.5, H * 2, 2.75, u), e.restore();
      }
    }
    e.restore();
  }
  var { sin: Ra, cos: Ia, abs: mr, sign: Ha } = Math, qa = { light: { face: "#F0D4C6", hollow: "#E6C3B4", side: "#DDB4A3" }, dark: { face: "#A98478", hollow: "#936F65", side: "#7D5D56" } }, Po = { y: 102, w: 100, h: 32 }, Ue = { x: 90, y: 98, w: 30, h: 12 }, ps = { w: 22, h: 8 }, br = 8, Co = 0.38;
  function To({ x: e, y: t, w: o, h: s, plump: n, curl: r }, a = 0) {
    let l = (h) => Ha(h) * mr(h) ** (2 / n), i = Array.from({ length: 48 }, (h, p) => {
      let m = p / 48 * N, b = l(Ia(m)), k = Ra(m);
      return [e + o * b, t + s * l(k) - r * mr(b) ** 3 + a * R(k * 3)];
    }), d = new Path2D(), u = i[47];
    return d.moveTo((u[0] + i[0][0]) / 2, (u[1] + i[0][1]) / 2), i.forEach((h, p) => {
      let m = i[(p + 1) % 48];
      d.quadraticCurveTo(h[0], h[1], (h[0] + m[0]) / 2, (h[1] + m[1]) / 2);
    }), d.closePath(), d;
  }
  function wr(e, t, o, s) {
    if (t <= 0) return;
    let n = j(t, 0, 0.2, 0.48, 0.76), r = y(t, 0.08, Co), a = y(t, 0.36, 0.84), c = y(t, 0.42, 0.92), l = (a + c) / 2, i = j(t, 0.7, 0.84, 0.86, 1), d = y(t, 0.72, 1), u = f(Ue.x - ps.w, -Po.w, a) - 3 * i, h = f(Ue.x + ps.w, Po.w, c) + 3 * i, p = { x: (u + h) / 2, y: f(Ue.y + f(26, -14, r), Po.y, l), w: (h - u) / 2, h: f(ps.h, Po.h, l) * (1 - 0.06 * i), plump: f(2, 2.3, l), curl: 7 * d }, { face: m, hollow: b, side: k } = qa[s ? "dark" : "light"], v = (g, P) => {
      e.fillStyle = P, e.fill(g);
    };
    e.save(), jt(e, Ue.x, Ue.y, Ue.w * n, Ue.h * n, o), nn(e, To({ ...p, x: p.x + 2, y: p.y + 4 }, br), 0.8 * y(t, Co, 0.7), s), e.save(), t < Co && Wn(e, Ue.x, Ue.y, Ue.w * n, Ue.h * n), v(To(p, br), k), v(To(p), m);
    let w = y(t, 0.56, 0.96);
    w > 0.02 && v(To({ ...p, y: p.y - 2, w: p.w * 0.8 * w, h: p.h * 0.66 * w, curl: 4 * d }), b), e.restore(), t < Co && jt(e, Ue.x, Ue.y, Ue.w * n, Ue.h * n, o, true), e.restore();
  }
  var { sin: Ge, cos: rn, exp: ja, abs: Ot, PI: Ct } = Math, Xn = 30, Nn = 9.2, ze = { lit: "#74B8FF", base: "#2E8EFF", deep: "#1B63CF" }, yn = { lit: "#6C8BFF", base: "#4562EE", deep: "#2F44B8" }, Un = { lit: "#A995FF", base: "#8168F3", deep: "#5B43C6" }, fs = { lit: "#FF9CC4", base: "#FA649F", deep: "#C93E7B" }, Xe = { lit: "#FF9A8A", base: "#FF7062", deep: "#D44A47" }, Vn = { lit: "#FFBE8C", base: "#FF9B61", deep: "#DD6F3B" }, Ne = { lit: "#FFE08A", base: "#FFC03D", deep: "#EC951F" }, ut = { lit: "#7BE3C7", base: "#30C5A2", deep: "#148E78" }, ms = { lit: "#F8CFA0", base: "#EDB67E", deep: "#C98850" }, ie = { lit: "#FFF5E2", base: "#FFE8C6", deep: "#E6BF8A", print: "#EDC591" }, bs = { lit: "#A3B3DC", base: "#7487BC", deep: "#5768A0" }, ws = "#2A3568";
  function Mt(e, t, o) {
    e.fillStyle = o, e.fill(t);
  }
  function W(e, t, o, s, n, r, a) {
    s <= 0 || n <= 0 || (e.fillStyle = a, e.beginPath(), e.roundRect(t, o, s, n, Math.min(r, s / 2, n / 2)), e.fill());
  }
  function ke(e, t, o, s, n, r, a = 0) {
    s <= 0 || n <= 0 || (e.fillStyle = r, e.beginPath(), e.ellipse(t, o, s, n, a, 0, N), e.fill());
  }
  function He(e, t, ...o) {
    let s = new Path2D();
    Fe(s, o, 1, 56), Mt(e, s, t);
  }
  var Yt = (e, t, ...o) => Mt(e, ot(o), t);
  function be(e, t, o, s, n, r, a) {
    let c = e.createLinearGradient(t, o, s, n);
    return c.addColorStop(0, r), c.addColorStop(1, a), c;
  }
  function Fo(e, t, o, s, n, r) {
    if (r < 0.01) return;
    let a = e.createRadialGradient(t, o, 0, t, o, s);
    a.addColorStop(0, n), a.addColorStop(0.5, n + "80"), a.addColorStop(1, n + "00"), Pt(e, r, () => ke(e, t, o, s, s, a));
  }
  function Pt(e, t, o) {
    t < 0.01 || (e.save(), e.globalAlpha *= R(t), o(), e.restore());
  }
  function kn(e, t, o, s, n) {
    e.save(), e.translate(t, o), e.rotate(s), n(), e.restore();
  }
  function Ao(e, t) {
    e.translate(0, Xn), e.scale(1 - t * 0.7, 1 + t), e.translate(0, -Xn);
  }
  var an = (e) => e.transform(1, -0.075, 0, 1, 0, 0);
  function Et(e, t, o = 0.8) {
    let s = (e - t) / o;
    return s <= 0 ? 0 : s > 1.5 ? 1 : 1 - ja(-6 * s) * rn(9 * s);
  }
  var $t = (e, t, o, s, n) => e.again ? j(e.c, t, o, s, n) : 0, Oa = (e, t, o) => {
    let { t: s } = t, n = 0.5 * j(s, 0.28, 0.35, 0.37, 0.47), r = Math.max(n, y(s, 0.56, 0.98)), a = $t(t, 0.15, 0.55, 0.75, 1.5), c = r * (0.86 + 0.05 * Ge(s * 1.9) + 0.24 * Math.max(a, j(s, 0.6, 0.95, 1, 1.7))), l = Math.max(j(s, 0.62, 0.92, 1.15, 1.65), a);
    Fo(e, 0, -15, 41, o ? "#FFB52E" : "#FFC94F", c * (o ? 0.62 : 0.78)), Ao(e, 0.075 * j(s, 0.58, 0.76, 0.78, 1.1) - 0.06 * j(s, 0.34, 0.5, 0.5, 0.62)), Pt(e, y(l, 0.1, 0.7), () => {
      for (let u = -2; u <= 2; u++) {
        let h = u * 0.62, p = (m) => [Ge(h) * m, -15 - rn(h) * m, 2.3];
        He(e, Ne.base, p(27 + 2 * l), p(28.5 + 4.5 * l));
      }
    }), W(e, -5, 20, 10, 10, 4.5, bs.deep), W(e, -9, 15.5, 18, 8, 3.6, bs.base), W(e, -10.5, 9, 21, 8, 3.6, bs.lit);
    let i = new Path2D();
    i.moveTo(-9, 11), i.bezierCurveTo(-9, 3, -23.5, -1, -23.5, -15.5), i.arc(0, -15.5, 23.5, Ct, N), i.bezierCurveTo(23.5, -1, 9, 3, 9, 11), i.closePath(), Mt(e, i, be(e, -14, -36, 14, 10, "#DDEAFC", "#A5BEE6")), Pt(e, y(r, 0.35, 0.9), () => {
      let u = e.createRadialGradient(-2, -13, 3, 0, -14, 28);
      u.addColorStop(0, "#FFF3BF"), u.addColorStop(0.45, "#FFD65E"), u.addColorStop(1, "#FFB32B"), Mt(e, i, u);
    }), Fo(e, 0, -10, 17, "#FFFFFF", 0.85 * c);
    let d = [[-3.6, 8.5, 1.7], [-6.8, -7, 1.7], [-3.4, -12, 1.7], [0, -7.5, 1.7], [3.4, -12, 1.7], [6.8, -7, 1.7], [3.6, 8.5, 1.7]];
    Yt(e, "#6F87B8", ...d), Pt(e, y(r, 0, 0.45), () => Yt(e, "#F08A12", ...d)), Pt(e, 0.8, () => Yt(e, "#FFFFFF", ...[1.1, 1.2, 1.3, 1.4].map((u, h) => [rn(u * Ct) * 17.5, -15.5 + Ge(u * Ct) * 17.5, 1.5 + 0.35 * h])));
  };
  function Ya(e, t, o, s) {
    kn(e, t, o, s, () => {
      He(e, be(e, -4, 0, 4, 0, Xe.lit, Xe.deep), [0, -14, 3.6], [0, -20, 4.2], [0, -31, 1.9]), W(e, -4.4, -15, 8.8, 7, 2, Ne.lit), He(e, ze.base, [0, 0, 1], [0, -5.5, 4.6], [0, -8, 4]);
    });
  }
  var $a = (e, t) => {
    let { t: o } = t, s = (u, h) => {
      let p = new Path2D();
      p.moveTo(-36, u + 1), p.bezierCurveTo(-36, u - 10, -18, u - 17, 4, u - 17), p.bezierCurveTo(24, u - 17, 37, u - 10, 37, u), p.bezierCurveTo(37, u + 7, 29, u + 8, 21, u + 7), p.bezierCurveTo(12, u + 6.5, 10, u + 10, 12, u + 13), p.bezierCurveTo(14, u + 17, 6, u + 17, -2, u + 17), p.bezierCurveTo(-21, u + 17, -36, u + 11, -36, u + 1), p.closePath(), p.moveTo(5, u + 6), p.ellipse(0, u + 6, 5, 3.4, 0, 0, N), e.fillStyle = h, e.fill(p, "evenodd");
    };
    s(13, ms.deep), s(9.5, be(e, -20, -8, 20, 26, ms.lit, ms.base)), ke(e, -23, 8, 6.4, 4.8, Xe.base), ke(e, -11, -1, 6.4, 4.8, Ne.base), ke(e, 6, -1.5, 6.4, 4.8, ut.base), ke(e, -16, 18, 5.6, 4, Un.base);
    let n = j(o, 0.22, 0.36, 0.38, 0.52);
    ke(e, 23, 4, 7 + n, 5.2 + 0.6 * n, ze.base);
    let r = y(o, 0.5, 1.35), a = (u) => {
      let h = f(0.2, 2.92, u);
      return [27 * rn(h), -9 - 30 * Ge(h)];
    };
    if (r > 0.01) {
      let u = Array.from({ length: 25 }, (h, p) => {
        let m = p / 24 * r;
        return [...a(m), 1.6 + 3.3 * Math.pow(Ge(Ct * f(0.12, 0.92, m)), 0.7)];
      });
      Yt(e, be(e, 27, 0, -27, 0, ze.base, Un.lit), ...u);
    }
    let c = y(o, 0.38, 0.52), [l, i] = a(r), d = 5 * j(o, 1.3, 1.5, 1.52, 1.9) + 4 * $t(t, 0.1, 0.4, 0.8, 1.3);
    Ya(e, f(23, l, c) - 0.4 * d, f(f(-5, 3, n), i, c) - 0.4 * d, f(0.32, -0.34, r) - 0.035 * d);
  }, Ga = (e, t) => {
    let { t: o } = t, s = y(o, 0.12, 0.62), n = y(o, 0.56, 1.05), r = $t(t, 0.1, 0.5, 0.6, 1.15), a = -14 + 22 * s - 5 * n - 9 * r, c = -25 + 15 * n - 12 * r, l = Et(o, 0.92);
    e.save(), an(e), W(e, -31, -39, 48, 68, 6, ie.deep), W(e, -34, -41, 48, 68, 6, be(e, 0, -41, 0, 27, ie.lit, ie.base)), e.restore();
    let i = (d, u) => {
      e.save(), an(e), W(e, -27, -31, 24, 6, 3, d), W(e, -27, -19, 17, 6, 3, d), W(e, -4, -19, 7, 6, 3, d), W(e, -27, -7, 14, 6, 3, d), W(e, -4 - u, -7 - u, 13 + 2 * u, 6 + 2 * u, 3 + u, Ne.base), W(e, -27, 5, 30, 6, 3, d), W(e, -27, 17, 18, 6, 3, d), e.restore();
    };
    i(ie.print, 0), He(e, Ne.deep, [a + 18.5, c + 18.5, 4.4], [a + 29.5, c + 29.5, 5.6]), He(e, Ne.base, [a + 17.5, c + 17.5, 4.2], [a + 28, c + 28, 5]), ke(e, a + 1.8, c + 1.5, 22.5, 22.5, ze.deep), ke(e, a, c, 22.5, 22.5, be(e, a - 16, c - 16, a + 16, c + 16, ze.lit, ze.base)), e.save(), e.beginPath(), e.arc(a, c, 17, 0, N), e.clip(), ke(e, a, c, 18, 18, "#E3F1FF"), e.translate(a, c), e.scale(1.5, 1.5), e.translate(-a, -c), i("#A9CCF7", 0.5 * l), e.restore(), Pt(e, 0.75, () => Yt(e, "#FFFFFF", ...[1.13, 1.2, 1.27, 1.34].map((d) => [a + rn(d * Ct) * 19.8, c + Ge(d * Ct) * 19.8, 1.2])));
  }, Wa = (e, t) => {
    let o = (l) => 8 + 12 * (1 - l * l), s = (l, i, d, u) => {
      let h = i * l, p = o(l), m = Math.min(4, Ot(h) * 0.4), b = l < 0 ? -1 : 1, k = new Path2D();
      return k.moveTo(0, d), k.quadraticCurveTo(h * 0.35, d - p * 1.2, h - b * m, d - p), k.quadraticCurveTo(h, d - p, h, d - p + m), k.lineTo(h, u - p - m), k.quadraticCurveTo(h, u - p, h - b * m, u - p), k.quadraticCurveTo(h * 0.35, u - p * 1.2, 0, u), k.closePath(), k;
    }, n = (l) => {
      if (l > 0) W(e, 10, -20, 17, 16, 4, Xe.base), W(e, 10, 1, 17, 4.6, 2.3, ie.print), W(e, 10, 9, 11, 4.6, 2.3, ie.print);
      else for (let [i, d] of [[-20, 17], [-10.5, 17], [-1, 17], [8.5, 11]]) W(e, -27, i, d, 4.6, 2.3, ie.print);
    };
    for (let l of [-1, 1]) Mt(e, s(l, 38, -17, 30), l < 0 ? ut.base : ut.deep);
    for (let l of [-1, 1]) Mt(e, s(l, 34.5, -16, 26), ie.deep);
    for (let l of [-1, 1]) Mt(e, s(l, 34, -19, 24), be(e, 0, 0, l * 24, 0, ie.base, ie.lit)), n(l);
    let r = f(1, -1, y(t.c, 0.3, 1.3));
    if (Ot(r) > 0.995) return;
    let a = 1 - Ot(r), c = s(r, 34, -19, 24);
    Mt(e, c, ie.lit), Pt(e, 0.55 * a, () => Mt(e, c, ie.deep)), Pt(e, y(Ot(r), 0.25, 0.6), () => {
      e.translate(0, 8 - o(r)), e.scale(Ot(r), 1), n(r);
    });
  }, Va = (e, t) => {
    let { t: o, c: s } = t, n = (m, b) => [-37 + 47 * m + 27 * b, 13 + 13 * m - 14 * b], r = (m, b) => He(e, b, ...[n(0, 0), n(1, 0), n(1, 1), n(0, 1)].map(([k, v]) => [k, v + m, 2.6]));
    r(1.6, ie.deep), r(-1.2, be(e, -20, 0, 20, 26, ie.lit, ie.base));
    let a = y(s, 0.28, 1.4), c = (m) => n(f(0.1, 0.76, m), 0.5 + 0.23 * Ge(m * N * 1.25)), l = (m) => Yt(e, ze.base, ...Array.from({ length: 27 }, (b, k) => {
      let [v, w] = c(k / 26 * m);
      return [v, w - 1.2, 2.3];
    }));
    t.again && s < 0.28 && Pt(e, 1 - y(s, 0, 0.22), () => l(1)), a > 0.01 && l(a);
    let i = t.again ? 1 - y(s, 0, 0.28) : 0, [d, u] = c(s < 0.28 ? i : a), h = t.again && s < 0.28 ? 7 * Ge(Ct * i) + 4 * i : 4 * y(s, 1.4, 1.7), p = j(s, 0.28, 0.4, 1.25, 1.42);
    kn(e, d, u - 1.2 - h, 0.36 + 0.07 * p * Ge(o * 13) - 0.05 * y(s, 1.4, 1.7), () => {
      He(e, be(e, -5, 0, 5, 0, Ne.lit, Ne.deep), [0, -0.6, 0.7], [0, -9, 4.4], [0, -13, 4]), He(e, be(e, -6, 0, 6, 0, yn.lit, yn.deep), [0, -16, 4.8], [0, -28, 6.4], [0, -46, 5.6]), W(e, -6.4, -30, 12.8, 4.2, 1.6, Ne.base);
    });
  }, Ua = (e, t) => {
    let { t: o } = t, s = 11 * (1 - Et(o, 0.08, 0.7)) - 1.6 * $t(t, 0.1, 0.3, 0.4, 0.8);
    for (let l of [-1, 1]) {
      let i = (d, u, h) => {
        let p = (m, b) => [l * (m - s) + d, b + u, 5.6];
        Yt(e, h, p(20, -29), p(32, -3), p(20, 23));
      };
      i(2, 1.6, Un.deep), i(0, 0, be(e, 0, -34, 0, 28, Un.lit, Un.base));
    }
    let n = [{ x: -14, y: -12, w: 27, color: Ne.base }, { x: -14, y: 6, w: 12, color: ut.base }], r = n[0].x, a = n[0].y;
    n.forEach((l, i) => {
      let d = 0.38 + i * 0.42, u = y(o, d, d + 0.34);
      W(e, l.x, l.y - 4, l.w * u, 8, 4, l.color), o > d - 0.03 && (r = l.x + l.w * u + 3 * u, a = l.y);
    });
    let c = y(o, 1.3, 1.6);
    Pt(e, 1 - c * y(Ge(o * 4.4), 0.1, 0.7), () => W(e, r, a - 7, 4.8, 14, 2.4, ze.base));
  }, Xa = (e, t) => {
    let { c: o } = t, s = t.again ? N * y(o, 0.1, 1.05) : Ct * (1 + y(o, 0.1, 0.85)), n = rn(s), r = t.again && o < 0.55 ? 1 : Et(o, 0.62, 1);
    e.translate(0, -5 * Ot(Ge(s))), an(e);
    let a = Math.sign(n || 1) * Math.max(0.05, Ot(n)), c = (d) => W(e, -34, -30, 68, 58, 6, d);
    if (e.save(), e.translate(2.4, 1.8), e.scale(a, 1), c(ie.deep), e.restore(), e.scale(a, 1), n < 0) {
      c(ie.base), W(e, -13, -7, 26, 12, 6, ie.print);
      return;
    }
    c(ie.lit), e.beginPath(), e.roundRect(-28, -24, 56, 41, 3.5), e.clip(), e.fillStyle = be(e, 0, -24, 0, 14, "#4FA9FF", "#C4E7FF"), e.fillRect(-28, -24, 56, 41);
    let l = f(20, -9, r);
    Fo(e, 11, l, 19, "#FFE9A6", 0.8 * R(r)), ke(e, 11, l, 8, 8, Ne.base);
    let i = 2.5 * Ge(o / Nn * N);
    He(e, "#FFFFFF", [-17 + i, -13, 3.2], [-7 + i, -13, 3.2]), ke(e, -12.5 + i, -15.5, 4.6, 4.6, "#FFFFFF"), ke(e, 17, 20, 29, 17, ut.lit), ke(e, -13, 24, 31, 19, be(e, 0, 5, 0, 18, ut.base, ut.deep));
  }, Na = (e, t) => {
    let { t: o, c: s } = t, n = 0.5, r = (t.again ? y(s, 0.02, 0.3) : 1) * (1 - Math.pow(R((s - 0.36) / (n - 0.36)), 2)), a = j(s, n, n + 0.07, n + 0.08, n + 0.24);
    Ao(e, -0.035 * a), an(e), W(e, -31.5, -13, 68, 43, 6, yn.deep), W(e, -34, -15, 68, 43, 6, be(e, 0, -15, 0, 28, "#5B77F7", yn.base));
    let l = (t.again ? 1 : Et(o, n + 0.02, 0.7)) * (1 + 0.12 * a);
    l > 0.02 && He(e, ie.lit, [-6 * l, 4 - 7.5 * l, 2.4 * l], [-6 * l, 4 + 7.5 * l, 2.4 * l], [8 * l, 4, 2.4 * l]);
    let i = s < n ? t.again ? 1 - y(s, 0.05, 0.4) : 0 : (s - n) / (Nn - n);
    W(e, -26, 18.5, 52, 4.4, 2.2, yn.deep), W(e, -26, 18.5, 4.4 + 47.6 * i, 4.4, 2.2, Xe.base), ke(e, -23.8 + 47.6 * i, 20.7, 3.9, 3.9, Xe.lit), kn(e, -32, -16, -0.35 * r - 0.05 * a, () => {
      W(e, 0.5, -11, 68, 13, 4, yn.deep), e.beginPath(), e.roundRect(-2, -13, 68, 13, 4), e.clip(), e.fillStyle = ie.lit, e.fillRect(-2, -13, 68, 13), e.fillStyle = ws;
      for (let d = 0; d < 3; d++) {
        let u = 3 + d * 23;
        e.beginPath(), e.moveTo(u + 7, -13), e.lineTo(u + 18, -13), e.lineTo(u + 11, 0), e.lineTo(u, 0), e.closePath(), e.fill();
      }
    });
  }, Ka = (e, t) => {
    let { c: o } = t, s = j(o, 0.1, 0.3, 1.75, 2.35) * (1.1 - 0.6 * y(o, 0.4, 2)), n = Ge((o - 0.1) * 9), r = 7.5 * s * Math.max(0, n), a = 7.5 * s * Math.max(0, -n), c = (l) => {
      let i = (d, u, h, p) => {
        let m = s * (1 - Math.min(1, h / 2.5)) * 0.1;
        ke(e, d, u - h, 12 * (1 + m), 9 * (1 - m), l, -0.35), Yt(e, l, [d + 8.6, u - 3 - h, 3.1], [d + 8.6, p - h, 3.1]);
      };
      i(-20, 20, r, -30), i(16, 16, a, -36), He(e, l, [-11.4, -31 - r, 3.1], [-11.4, -23 - r, 3.1], [24.6, -37 - a, 3.1], [24.6, -29 - a, 3.1]);
    };
    kn(e, 0, Xn, 0.03 * s * n, () => {
      e.translate(0, -Xn), e.save(), e.translate(2.3, 1.4), c(fs.deep), e.restore(), c(be(e, 20, -38, -22, 28, fs.lit, fs.base));
    });
  }, _a = (e, t) => {
    let { t: o } = t;
    [ut, ze, Xe].forEach((s, n) => {
      let r = (n - 1) * 24.5, a = 0.12 + n * 0.15, c = $t(t, 0.08 + n * 0.13, 0.32 + n * 0.13, 0.36 + n * 0.13, 0.85 + n * 0.13), l = f(5, [23, 39, 59][n], Et(o, a, 0.85)) + [9, -7, 5][n] * c, i = 26, d = i - l, u = new Path2D();
      u.moveTo(r - 10, d), u.lineTo(r - 10, i), u.ellipse(r, i, 10, 4, 0, Ct, 0, true), u.lineTo(r + 10, d), u.closePath();
      let h = be(e, r - 10, 0, r + 12, 0, s.base, s.deep);
      h.addColorStop(0.5, s.base), Mt(e, u, h), ke(e, r, d, 10, 4, s.lit);
    });
  }, Ja = (e, t) => {
    let { t: o } = t, s = j(o, 0.92, 1.02, 1.03, 1.3);
    Ao(e, -0.05 * s), an(e), W(e, -33, -9, 70, 36, 5, ut.deep), [Xe, Ne, ze].forEach((n, r) => {
      let a = 1 - Et(o, 0.12 + r * 0.2, 0.75), c = $t(t, 0.1 + r * 0.14, 0.3 + r * 0.14, 0.32 + r * 0.14, 0.62 + r * 0.14), l = -34 + r * 10 - 15 * a - 5 * c;
      kn(e, [-6, 7, -4][r] * a, l, [-0.2, 0.17, -0.12][r] * a, () => {
        let i = be(e, 0, -5, 0, 28, n.lit, n.base);
        W(e, -27 + r * 18, -5, 18, 14, 3.5, i), W(e, -27, 0, 54, 34, 4, i);
      });
    }), W(e, -32.5, 0, 70, 30, 6, ut.deep), W(e, -35, -2, 70, 30, 6, be(e, 0, -2, 0, 28, "#4AD6B4", ut.base)), W(e, -9, 10, 18, 6, 3, ie.lit);
  }, Qa = (e, t) => {
    let { t: o, c: s } = t, n = [0, -27], r = [{ x: -27, y: 11, r: 11, hue: Xe }, { x: 27, y: 11, r: 11, hue: ut }, { x: 0, y: 19, r: 11, hue: Ne }].map((c, l) => {
      let i = Et(o, 0.1 + l * 0.11, 0.8), d = (t.again ? 0.1 : 0.72) + l * 0.13, u = y(s, d, d + 0.42);
      return { ...c, sent: u, out: i, x: f(n[0], c.x, i), y: f(n[1], c.y, i), got: j(s, d + 0.34, d + 0.5, d + 0.56, d + 1.1) };
    });
    for (let c of r) He(e, ze.lit, [...n, 6], [c.x, c.y, 3.2]);
    for (let c of r) {
      let l = 3.4 * Ge(Ct * c.sent);
      l > 0.2 && ke(e, f(n[0], c.x, c.sent), f(n[1], c.y, c.sent), l, l, "#FFFFFF");
    }
    for (let c of r) {
      let l = c.r * (0.35 + 0.65 * c.out) * (1 + 0.13 * c.got);
      Fo(e, c.x, c.y, l * 1.75, c.hue.base, 0.6 * c.got), ke(e, c.x, c.y, l, l, be(e, c.x - 7, c.y - 9, c.x + 6, c.y + 10, c.hue.lit, c.hue.base));
    }
    let a = 1 + 0.06 * j(s, t.again ? 0 : 0.6, t.again ? 0.14 : 0.74, t.again ? 0.16 : 0.76, t.again ? 0.5 : 1.1);
    ke(e, ...n, 16 * a, 16 * a, be(e, -9, -40, 9, -13, ze.lit, ze.base));
  }, Za = (e, t) => {
    let { t: o, c: s } = t, n = Math.floor(o / Nn) + y(s, 0.15, 1.3), r = j(s, 1.26, 1.34, 1.6, 1.95), a = r * Ge(s * 46);
    e.translate(0, -2.5 * r);
    for (let c of [-1, 1]) He(e, Xe.deep, [c * 14, 17, 3.6], [c * 20, 26.4, 3.4]);
    kn(e, 0, 26, 0.045 * a, () => {
      e.translate(0, -26), W(e, -2.2, -40 + Ot(a), 4.4, 14, 2.2, Xe.deep);
      for (let l of [-1, 1]) ke(e, l * 16.5, -29.5 - 0.8 * l * a, 10.5, 8, be(e, 0, -38, 0, -22, Ne.lit, Ne.base), l * 0.62);
      ke(e, 2.2, -1.6, 26, 26, Xe.deep), ke(e, 0, -3, 26, 26, be(e, -14, -24, 14, 20, Xe.lit, Xe.base)), ke(e, 0, -3, 19, 19, ie.lit);
      let c = (l, i, d, u) => He(e, u, [0, -3, d], [Ge(l * N) * i, -3 - rn(l * N) * i, d]);
      c((2 + n) / 12 + 0.02, 8.5, 2.5, ws), c(n, 13, 2.1, ze.base), ke(e, 0, -3, 3.4, 3.4, ws);
    });
  }, ei = (e, t) => {
    let { t: o } = t, s = y(o, 0.08, 0.42), n = Et(o, 0.36, 0.9), r = $t(t, 0.1, 0.4, 0.6, 1.1);
    an(e);
    let a = (l) => He(e, l, [-31, -6, 3], [31, -6, 3], [0, -6 + f(24, -23, s), 3.4]);
    W(e, -32.5, -8, 70, 38, 5, Vn.deep), s > 0.5 && a(Vn.deep), W(e, -35, -10, 70, 38, 5, "#C95F31");
    let c = f(-6, -43, n) + 5 * r;
    e.save(), e.translate(0, c), W(e, -26, 0, 52, 22 - c, 5, be(e, 0, 0, 0, 40, ie.lit, ie.base)), W(e, -18, 8, 16, 6, 3, ze.base), W(e, -18, 18, 36, 5, 2.5, ie.print), W(e, -18, 27, 27, 5, 2.5, ie.print), e.restore();
    for (let l of [-1, 1]) He(e, Vn.base, [l * 32, -6, 3], [l * 32, 25, 3], [l * 3, 13, 3]);
    He(e, be(e, 0, 6, 0, 28, Vn.lit, "#FFAA74"), [-32, 25, 3], [32, 25, 3], [0, 9, 3.4]), s <= 0.5 && a(Vn.lit);
  }, ti = (e, t) => {
    let { t: o } = t, s = $t(t, 0.08, 0.36, 0.55, 1), n = Math.pow(R((o - 0.16) / 0.46), 2), r = j(o, 0.6, 0.7, 0.71, 0.95), a = Math.max(y(o, 0, 0.2) * (1 - Et(o, 0.6, 0.7)), 0.55 * s);
    Ao(e, -0.05 * r), an(e), W(e, -32, -29, 30, 20, 6, ze.deep), W(e, -32, -21, 69, 50, 6, ze.deep), W(e, -34.5, -31, 30, 20, 6, "#2278E3"), W(e, -34.5, -23, 69, 50, 6, "#2278E3");
    let c = f(-48, -27, n) - 6 * s + 2 * r;
    e.save(), e.translate(0, c), W(e, -26, 0, 54, 20 - c, 5, be(e, 0, 0, 0, 34, ie.lit, ie.base)), W(e, -18, 7, 14, 5.4, 2.7, Xe.base), W(e, 0, 7, 20, 5.4, 2.7, ie.print), W(e, -18, 17, 38, 5.4, 2.7, ie.print), e.restore();
    let l = -9 + 9 * a, i = 4.5 * a;
    He(e, be(e, 0, l - 4, 0, 28, ze.lit, ze.base), [-30.5, 23.5, 4], [30.5, 23.5, 4], [30.5 + i, l, 4], [-30.5 - i, l, 4]);
  }, ni = { plan: { draw: Oa, wide: 13 }, image: { draw: $a, wide: 32 }, search: { draw: Ga, wide: 25 }, read: { draw: Wa, wide: 31 }, edit: { draw: Va, wide: 27 }, code: { draw: Ua, wide: 27 }, picture: { draw: Xa, wide: 31 }, video: { draw: Na, wide: 32 }, audio: { draw: Ka, wide: 25 }, data: { draw: _a, wide: 32 }, organize: { draw: Ja, wide: 32 }, dispatch: { draw: Qa, wide: 24 }, automation: { draw: Za, wide: 22 }, inbox: { draw: ei, wide: 32 }, file: { draw: ti, wide: 32 } };
  function kr(e, t, o, s) {
    let { draw: n, wide: r } = ni[t], a = new Path2D();
    a.ellipse(2, Xn - 1, r, 5, 0, 0, N), nn(e, a, 1, s), e.save(), n(e, { t: o, c: o % Nn, again: o >= Nn }, s), e.restore();
  }
  var { sin: Gt, cos: oi } = Math, si = 30, vn = (e, t) => Wn(e, t.x, t.y, t.w, t.h), Tt = (e, t, o, s = false) => jt(e, t.x, t.y, t.w, t.h, o, s), ri = { w: 33, h: 10.4, tilt: 0, curve: 13, gap: 28, drop: -1, corner: 0 }, ys = (e, t, o) => ({ w: f(e.w, t.w, o), h: f(e.h, t.h, o), tilt: f(e.tilt, t.tilt, o), curve: f(e.curve, t.curve, o), gap: f(e.gap, t.gap, o), drop: f(e.drop, t.drop, o), corner: f(e.corner, t.corner, o) }), vr = /* @__PURE__ */ new WeakMap(), gr = /* @__PURE__ */ new WeakMap();
  function ai(e, t, o) {
    let s = gr.get(e);
    if (s && s.t === t.t) return s;
    let n = s ? t.t - s.t : 0, r = n > 0 && n < 0.3 ? 1 - Math.exp(-n * 26) : 1, a = Math.max(y(o.lookBack, 0.1, 0.45), y(o.leap, 0.2, 0.6)), c = [t.eyes[1], t.eyes[0]].map((d) => ys(d, ri, a)), l = s?.face ?? c, i = { t: t.t, face: [ys(l[0], c[0], r), ys(l[1], c[1], r)], chin: f(s?.chin ?? 0, t.thinking && !t.wait ? 1 : 0, n > 0 && n < 0.3 ? 1 - Math.exp(-n * 13) : 1) };
    return gr.set(e, i), i;
  }
  var Bo = 118, Oe = { x: -17, y: Bo * st - 30, yaw: deskModel.headYaw, f: 22 }, xr = (e, t, o, s, n) => {
    let r = j(e, 0.32, 0.6, 1.4, 1.66);
    return { x: t, y: o, w: s * r, h: n * r };
  };
  function ci(e, t, o, s) {
    let n = { yaw: Oe.yaw, f: Oe.f, open: t.lid, up: f(-70, 0, t.rise) + 8 * t.lift, deck: 1 }, r = (a) => {
      e.save(), t.rise < 0.97 && vn(e, o), e.translate(Oe.x, Oe.y), a(), e.restore();
    };
    if(t.rise>.97&&Flow.plane(e,n,e.getTransform().translate(Oe.x,Oe.y),s))return
    if(t.rise<=.97)Flow.hiddenDesk(e,n,e.getTransform().translate(Oe.x,Oe.y))
    if(t.rise>.97&&frameDark){
      const m={...n,k:1}
      r(()=>{const p=Rig.plane({o:{yaw:n.yaw},dy:0,pr:a=>[a[0],a[2]*De-(a[1]+n.up)*st]},Rig.THEME,m)
        e.lineJoin='round';e.lineWidth=4.55;e.strokeStyle='#f8faff';e.stroke(p.base);e.stroke(p.lid)})
    }
    r(() => bo(e, n)), t.lid > 0.2 && s(), r(() => wo(e, n)), t.lid <= 0.2 && s();
  }
  var Eo = (e, t, o, s) => f(f(e, t, s), f(t, o, s), s);
  function ui(e, t, o) {
    let s = [], n = 1 - y(e.shy, 0, 0.22);
    if (e.q) {
      let r = (w, g) => {
        let [P, C] = mt(Oe.f + w, 16, g, Oe.yaw);
        return { x: Oe.x + P, y: Oe.y + C };
      }, a = (w, g) => e.typing * n * g * Math.pow(0.5 + 0.5 * Gt(24 * e.t + w * 1.57), 1.5), c = (w) => w === e.scanSide ? y(e.scan, 0.3, 1) : 0, l = r(8, deskModel.far), i = c(1), d = Math.max(-20, f(-70, 0, e.rise) + 8 * e.lift), [u, h] = mt(Oe.f + 14, d + 14, 8, Oe.yaw), p = y(e.q, 0.46, 0.88), m = y(e.lid, 0.1, 0.6);
      s.push({ x: Eo(f(f(38, Oe.x + u, p), l.x, m), 62, 100, i), y: Eo(f(f(t + 54, Oe.y + h, p), l.y - a(1, 7), m), 60, -8, i), k: 0.95 * y(e.q, 0.39, 0.59) * n, front: e.lid <= 0.2 });
      let b = r(4, deskModel.near), k = c(-1), v = y(Math.max(e.knock, e.paper), 0, 0.7);
      s.push({ x: f(Eo(f(b.x, -16 + 1.5 * Gt(e.t * 5), o), -112, -120, k), 38, v), y: f(Eo(f(b.y - a(-1, 9), t + 60, o), 84, -6, k), 70, v), k: 0.95 * y(e.lid, 0.16, 0.63) * n, front: Math.max(k, o) * (1 - v) > 0.35 });
    }
    if (e.shy && !e.headset && !e.sliders) {
      let r = e.q ? y(e.shy, 0.22, 1) : y(e.shy), a = f(12, 46, e.peek);
      s.push({ x: f(-24, -30, r) + 8 * e.turn, y: t + f(44, a, r), k: 1.12 * r, front: true });
    }
    if (!e.work && !e.headset && !e.sliders && !e.magic) {
      let r = y(e.reaction, 0.05, 0.6), a = (c, l, i) => {
        for (let d of [-1, 1]) s.push({ x: d * c, y: t + l + d * i, k: r, front: true });
      };
      e.mood === "excited" ? a(38, 56, 4 * Gt(e.t * 15)) : e.mood === "surprise" ? a(f(40, 62, r), 44, 0) : e.mood === "joy" ? a(76, -6, 3 * Gt(e.t * 16)) : e.mood === "confused" && s.push({ x: -14, y: t + 59 + 1.5 * Gt(e.t * 4), k: r, front: true });
    }
    return s.filter((r) => r.k > 0.03);
  }
  function hi(e, t, o, s, n, r, a, deferEyes) {
    let { work: c } = t, l = 9 + t.bob - 8 * c + 10 * o.crouch + 188 * o.dive;
    e.save(), e.translate(-14 * c + 4 * t.turn - 6 * t.lift + 5 * t.reach, l), e.scale(1 + 0.04 * o.crouch, 1 - 0.09 * o.crouch), e.translate(0, Bo * st);
    let i = e.getTransform().inverse(), d = K(s.pose, { kf: 0, ku: Bo, lift: 0, hl: s.pose.hl + 0.1 * o.lookBack }), u = It(e, d, { deferEyes, working:c>.5, yaw: s.yaw + 0.34 * c, lookYaw: s.lookYaw, lookPitch: s.lookPitch, face: n.face, lid: 1, px: -0.9 * t.x * (1 - 0.4 * c), py: -0.8 * t.y, dark: r, shade: 0, headOnly: true, worn: (m) => ds(e, t, m) });
    e.restore();
    let h = ui(t, l, n.chin), p = (m) => {
      for (let b of h) b.front === m && sn(e, b.x, b.y, b.k, r);
    };
    return t.rise > 0.01 ? ci(e, t, a, () => p(false)) : p(false), p(true), { shape: u, inverse: i };
  }
  function di(e, t, o, s, n, r, a, c) {
    let l = t.full ? s.pose : K(s.pose, { kf: 0, ku: Bo, lift: f(-235, -71, o.peek) + 2.5 * Gt(t.t * 3) * o.peek });
    e.save(), vn(e, c), e.translate(0, a), It(e, l, { yaw: s.yaw, lookYaw: s.lookYaw, lookPitch: s.lookPitch, tail: s.tail, tuck: 1, face: n.face, lid: 1, px: -0.6 * t.x, py: -0.5 * t.y, dark: r, shade: 0, headOnly: !t.full }), e.restore(), Tt(e, c, t.t, true);
    let i = 0.8 * y(o.peek, 0.45, 0.95), d = c.y + c.h * Math.sqrt(1 - 0.52 ** 2) - 3;
    for (let u of [-1, 1]) sn(e, u * 0.52 * c.w, d, i, r);
  }

  // 前后拖动也要逐帧算惯性，只有停留的那帧才画。
  function poseFrame(c,t,a){
    const l=ko(t),p=ai(c,l,a),m=vo(c,l,a);
    let mat=0;
    if (l.full && !a.away && !a.aperture) {
      let B = vr.get(c), z = Math.min(1, Math.max(0, (l.idle - 5.23) / 0.8)), H = B ? B.k - (l.t - B.t) / 0.65 : 0, U = Math.max(z, H, c.act === "wake" ? 1 - c.clock / 0.72 : 0);

      vr.set(c,{k:U,t:l.t});mat=U;
    }
    return {l,p,m,mat};
  }
  // 两种形态使用同一帧表情、注意点和工作道具时钟。
  // 普通动作从正坐出发，脚掌和尾巴留在地面，不运行走路、跳跃或睡眠控制器。
  const seatedIDs = new Set(('sliders focus alert pet excited surprise nervous proud joy sad smile home blink gaze accept fetch lid single type check failure cancel cancel-open give close putaway hover petlive face sliders-off settings-work brush fish pat').split(' '))
  function pairedBody(g,frame,dark,attention,id,seconds){
    // B 组的眼形、眨眼、注视点始终来自头像本帧。背、肩、爪和支点按事件编排。
    let {l,m,p}=frame
    if(attention){
      const d=R(attention)
      l={...l,x:f(l.x,.88,d*.7),y:f(l.y,-.71,d*.7)}
      m={...m,lookPitch:m.lookPitch+.12*d,lookYaw:m.lookYaw-.18*d,pose:ee(m.pose,{earL:.18*d,ku:1.5*d})}
    }
    const {sin,cos,PI,max,pow}=Math
    const {t,q,reach,lid,rise,work,paper,sliders,magic,check}=l
    const s=Math.round(seconds*60)/60, w=(a,b,c,d)=>j(s,a,b,c,d)
    const front=PI/2,desk=y(q,.18,.75),lift=y(q,.39,.63),assist=y(q,1.16,1.45)
    const pull=j(q,.36,.63,.88,1.32),fold=sin(PI*lid)
    const sit=front-.67*desk-.22*sliders-.23*magic
    const pos=(x,z)=>[x*cos(sit)+z*sin(sit),-x*sin(sit)+z*cos(sit)]
    const turn=m.yaw+.34*work+(m.lookYaw||0)
    const body=K(m.pose,{
      kf:24+5*desk+6*reach,ku:118-4*desk-5*reach+2*l.lift,
      cf:12+5*desk+5*reach,cu:66-1.5*desk-3.8*reach,
      hu:36,arch:6,blr:-34,brr:34,flr:-13,frr:13,tl:1.35-.27*desk,
      lean:0,support:-5*pull,curl:0,sink:.26*reach,leap:0
    })
    function paw(side,k,fore,high,right){
      if(k<=0)return
      body[side+'f']=f(body[side+'f'],fore,k)
      body[side+'u']=f(body[side+'u'],high,k)
      body[side+'r']=f(body[side+'r'],right,k)
    }
    function point(side,k,x,sy,z=34){
      const [F,Z]=pos(x,z)
      paw(side,k,F,(z*De-sy)/st,Z)
    }
    function lower(k){
      body.sink=R(body.sink+.85*k)
      body.cf+=4*k;body.cu-=8*k;body.kf+=6*k;body.ku-=14*k
      body.hp-=.10*k
    }
    function liftChest(k){
      body.cu+=5*k;body.ku+=8*k;body.hp+=.048*k
    }
    function shift(x){
      body.lean+=x;body.support-=x*.72
    }
    // 一只爪停在键面，另一只停在下落之前。再次低头后恢复交替。
    let freeze=0,hoverHeight=0,nearTap=0,farTap=0,gesture=0
    switch(id){
      case 'home':break
      case 'smile':{
        liftChest(.34*w(.32,.89,1.25,2.06));body.curl=.3*w(.72,1.19,1.35,2.02)
        break
      }
      case 'blink':{
        const slow=w(.37,.52,.56,.84)+w(1.05,1.24,1.28,1.65)
        body.hp-=.033*slow;body.ku-=1.6*slow;body.cu-=.6*slow
        break
      }
      case 'alert':{
        const hear=w(.25,.41,1.46,1.88),orient=w(.35,.58,1.52,1.99)
        liftChest(.92*hear);shift(6*orient);body.kf-=3.8*hear
        body.curl=.74*w(.34,.54,.63,1.32)-.26*w(1.11,1.4,1.6,2)
        break
      }
      case 'gaze':{
        const up=w(.43,.84,1.36,1.8),down=w(1.52,1.97,2.53,3.16)
        shift(5*up-6*down);liftChest(.58*up);lower(.3*down)
        body.curl=.43*w(1.66,2.05,2.17,2.73)
        break
      }
      case 'hover':{
        const lean=w(.32,.62,1.07,1.61)
        body.kf+=5*lean;body.cf+=3*lean;liftChest(.61*lean);shift(-3*lean)
        body.hl-=.057*w(.44,.8,.98,1.47)
        break
      }
      case 'pet':{
        const a=w(.22,.63,.75,1.2),b=w(1.26,1.64,1.81,2.28)
        shift(7*a-5*b);lower(.26*a+.36*b);body.hp+=.139*(a+b)
        body.curl=-.33*w(.46,1.06,1.58,2.26)
        break
      }
      case 'petlive':{
        const rub=w(.20,.4,.48,.79)-w(.52,.78,.82,1.08)+w(.94,1.12,1.16,1.52)
        const push=w(1.21,1.56,1.76,2.31)
        shift(4* rub-8*push);body.hl+=.086*rub-.095*push;lower(.18*push)
        body.hp+=.12*push;body.curl=.4*w(1.51,1.96,2.21,2.83)
        break
      }
      case 'face':{
        // 先坐到另一侧，低头就爪，探看时只松开腕部。
        const brace=w(.2,.34,1.52,1.96),duck=w(.21,.46,1.36,1.96)
        shift(-5*brace);lower(.85*duck);body.hl+=.09*duck
        const k=w(.25,.52,1.37,1.78)
        const across=sin(PI*k)
        point('fr',k,-15-20*across,-77+30*l.peek+11*across,44)
        body.cover=k;body.curl=-.39*w(.31,.73,1.29,2.03)
        break
      }
      case 'excited':{
        // 蓄力、压地、弹起。落地先接前掌，再屈肩，后胯最后坐稳。
        const compress=w(.2,.34,.37,.54),air=R((s-.395)/.43)
        const arc=4*air*(1-air),land=w(.755,.92,.97,1.32)
        lower(.71*compress+.77*land);liftChest(.61*arc);body.leap=17*arc
        body.cf+=7*arc;body.kf+=9*arc;body.hl-=.063*arc
        for(const sign of [-1,1]){
          const lead=sign===-1?.036:0
          const raise=w(.34+lead,.51+lead,.56+lead,.76+lead)
          const stretch=w(.48+lead,.755+lead,1.01+lead,1.39+lead)
          paw(sign<0?'fl':'fr',1,26+16*stretch+9*raise,12+55*raise,sign*(13+19*raise+4*stretch))
          body.cover=max(body.cover,raise)
        }
        body.curl=-.36*compress+.92*w(.48,.81,.89,1.33)-.21*w(1.14,1.49,1.54,1.98)
        break
      }
      case 'surprise':{
        // 惊讶时后仰收爪，不起跳。
        const recoil=w(.215,.36,.62,1.21),seat=w(.30,.47,.8,1.36)
        body.cf-=7*recoil;body.kf-=10*recoil;liftChest(.83*recoil);lower(.19*seat)
        for(const sign of [-1,1]){
          const d=sign>0?.048:0,open=w(.255+d,.438+d,.67+d,1.13+d)
          paw(sign<0?'fl':'fr',open,35,64+sign*3,sign*46)
          gesture=max(gesture,open)
        }
        body.cover=gesture;body.curl=.91*w(.29,.49,.60,1.19)-.33*w(.92,1.38,1.45,1.98)
        break
      }
      case 'sad':{
        lower(.96*w(.27,.68,.9,1.55));body.kf-=6*w(.41,.83,1.04,1.51)
        body.curl=-.75*w(.43,.87,1,1.59);body.hl+=.077*w(.34,.69,.83,1.43)
        break
      }
      case 'accept':
      case 'fetch':
      case 'lid':
      case 'single':{
        // 连续工序共用实际门的进度，单独观看截段时也维持同一接触点。
        liftChest(.77*j(q,.06,.23,.31,.57));body.curl=.77*j(q,.16,.45,.64,.98)-.29*j(q,1,1.32,1.6,1.9)
        shift(-4*reach);body.hp-=.14*reach;body.cu+=3*fold
        if(id==='single')lower(.2*w(2.09,2.43,2.92,3.48))
        break
      }
      case 'focus':{
        const read=w(.96,1.26,1.59,1.94)
        lower(.27*(1-read));liftChest(.53*read);body.kf+=3*read
        freeze=check;hoverHeight=6;body.curl=-.28*w(1.24,1.6,1.73,2.23)
        break
      }
      case 'type':{
        nearTap=.92*w(.44,.55,.62,.77);farTap=w(.99,1.13,1.19,1.31)
        lower(.22*w(.33,.56,1.29,1.74));shift(2.3*nearTap-2.8*farTap)
        break
      }
      case 'check':{
        const read=w(.45,.74,1.07,1.41)
        freeze=check;hoverHeight=10;liftChest(read);body.kf-=4.8*read
        body.hl+=.071*read;body.curl=.39*w(.83,1.06,1.2,1.66)
        break
      }
      case 'nervous':{
        const hold=w(.12,.47,1.76,2.31),catchBreath=w(.87,1.09,1.16,1.44)
        lower(.41*hold);body.cf-=4*hold;body.kf-=5*hold;liftChest(.39*catchBreath)
        freeze=1;hoverHeight=5+4*catchBreath
        body.curl=.5*w(.42,.63,.66,.9)-.39*w(.84,1.06,1.07,1.41)+.22*w(1.56,1.78,1.84,2.16)
        break
      }
      case 'proud':
      case 'give':
      case 'close':
      case 'putaway':
      case 'joy':{
        liftChest(1.01*paper);shift(5.7*paper);body.kf-=4*paper
        body.curl=.55*paper-.28*pull;body.cu+=3*fold
        if(id==='give'){body.kf+=9*w(.86,1.14,1.29,1.59);body.cf+=5*w(.78,1.06,1.29,1.59)}
        if(id==='putaway'){lower(.22*w(0,.21,.28,.53));body.curl+=.34*w(.48,.85,.91,1.34)}
        if(id==='joy'){
          const spring=w(1.11,1.32,1.38,1.72),settle=w(1.52,1.77,1.81,2.28)
          lower(.36*w(.95,1.06,1.10,1.23)+.28*settle)
          body.leap=10*spring;liftChest(.65*spring)
          const unfurl=w(1.04,1.22,1.32,1.54)
          paw('fr',unfurl,37,59,29);paw('fl',w(1.12,1.29,1.37,1.61),39,49,-24);body.cover=unfurl
          body.hl-=.067*spring
          body.curl+=.76*w(1.32,1.69,1.86,2.53)
        }
        break
      }
      case 'failure':{
        const drop=w(.56,.97,1.41,2.37)
        lower(.71*drop);body.hl+=.092*drop;body.curl=-.72*w(.8,1.34,1.72,2.54)
        freeze=y(s,.46,.54)
        break
      }
      case 'cancel':{
        freeze=y(s,.3,.36);lower(.28*w(.44,.78,1.01,1.39))
        body.curl=-.33*w(.68,1.01,1.18,1.84)
        break
      }
      case 'cancel-open':{
        const catchUp=w(1.38,1.52,1.57,1.79)
        liftChest(.62*w(.21,.4,.48,.69)+.81*catchUp)
        body.cf-=5*catchUp;body.hp-=.11*reach;body.curl=.42*w(1.53,1.75,1.83,2.26)
        break
      }
      case 'sliders':
      case 'sliders-off':
      case 'settings-work':{
        const brace=id==='sliders'?y(s,.29,.5):id==='sliders-off'?1-y(s,1.29,1.62):w(.99,1.22,3.01,3.32)
        body.support-=5*brace;body.lean+=3*brace;body.cf+=6*sliders
        lower(.2*brace);body.hl-=.046*sliders;body.kf+=5*sliders
        body.curl=.34*sliders-.24*reach
        break
      }
      case 'pat':
      case 'brush':
      case 'fish':{
        const brace=w(.28,.5,1.69,2.08)
        body.support-=5*brace;body.lean+=3*brace;body.cf+=5*brace;body.kf+=5*brace
        if(id==='pat'){
          const rub=w(.75,.95,1.45,1.82)
          liftChest(.71*rub);body.hl+=.094*rub;body.curl=-.36*rub
        }else if(id==='fish'){
          const oops=w(.89,1.03,1.27,1.53)
          lower(.39*brace);liftChest(1.27*oops);body.kf-=7*oops;body.hl-=.13*oops
          body.curl=.64*w(1.01,1.21,1.3,1.76)
        }else{
          lower(.51*w(.43,.7,.74,1.05)+.38*w(1.15,1.5,1.58,1.95))
          shift(-5*w(.5,.76,.88,1.15));body.curl=-.45*w(.71,.98,1.33,1.76)
        }
        break
      }
    }

    const scale=.46-.02*desk,offset=-22*desk-4*sliders-3*magic+7*paper
    g.save()
    g.translate(offset*scale,36-4*desk);g.scale(scale,scale);g.lineCap=g.lineJoin='round'
    const palms={}
    let deskProp,door,gear,card,rail
    if(q>0){
      const yaw=deskModel.bodyYaw,F=40,up=f(-70,0,rise)+8*l.lift
      const [X,Y]=mt(F+Hn/2,0,0,yaw)
      door=xr(q,X,Y,75,27)
      if(rise>.01)deskProp={yaw,f:F,open:lid,up}
      const cosA=cos(yaw-sit),sinA=sin(yaw-sit)
      const tap=(side,k,fore,high,right)=>paw(side,k,fore*cosA-right*sinA,high,fore*sinA+right*cosA)
      const beat=(i,a)=>l.typing*(1-freeze)*a*pow(.5+.5*sin(24*t+i*1.57),1.5)
      // 掀盖爪跟随盖沿圆弧，内侧前掌扶住底座，松手之后才开始敲键。
      const reachIn=y(q,.58,.87),pullUp=y(q,.93,1.36),brace=y(q,1.14,1.46)
      const angle=f(PI,1.32,lid),release=y(lid,.60,.94)
      const fore=F+Hn+46*cos(angle),high=4+46*sin(angle)+13+max(-24,up)
      const hold=f(35,46,reachIn)-9*pullUp
      const ctrl=f(hold,fore,brace)
      const h=f(f(35,17+max(-22,up),reachIn),high,brace)
      const far=beat(1,13+3*farTap),near=beat(-1,14+3*nearTap)
      tap('fl',lift,f(ctrl,F+19,release),f(h,17.8+far,release),f(f(0,12,brace),-13,release))
      tap('fr',assist,F+13,17.8+near+max(0,up)+hoverHeight*freeze,32)
      palms.fl=.75*lift;palms.fr=.75*assist
      Tt(g,door,t)
    }
    if(paper){
      // 左侧门中冒出稿件，靠近稿件的爪先压住下角，再递向前。
      const show=y(paper,.22,.99),catchPage=y(paper,0,.47)
      const offer=id==='give'?w(.83,1.1,1.33,1.61):0
      const x=-62-5*show+5*offer,yc=f(39,-53,show)+5*offer
      card={x,y:yc,show,offer,catchPage}
      point('fr',catchPage,x+17,f(-5,yc+18,y(show,.47,1)),36+9*offer)
      palms.fr=f(palms.fr||0,.8,catchPage)
    }
    if(sliders){
      const n=sin(t*3),x=70,sy=-54,k=.83,grip=y(sliders,.07,.79)
      rail={x,sy,k}
      point('fl',grip,x+(15*n-4)*k,sy+(29+24*(1-sliders)-n)*k)
      palms.fl=.76*grip
    }
    if(magic){
      const a=l.trickTime,arm=j(a,.17,.51,1.26,1.62)
      const pickup=j(a,.53,.87,1.1,1.4),thru=j(a,.35,.58,1.27,1.5)
      let x=69,py=f(-37,-4,thru),angle=0
      if(id==='fish'){
        x-=5*pickup;py-=56*pickup;angle=.15*sin(22*a)
      }
      if(id==='brush'){
        const up=y(a,.4,.83),put=y(a,.95,1.25)
        x=f(f(43,69,up),73,put);py=f(-13,-48,up)+44*put;angle=f(1.34,.33,up)
      }
      point('fl',arm,x,py,39)
      gear={a,x,py,angle,pickup};palms.fl=.75*arm
      jt(g,70,2,32*magic,11*magic,a)
    }
    const view={yaw:sit,load:desk,gripping:1-y(lid,.51,.96),lookYaw:turn-sit,lookPitch:m.lookPitch,face:p.face,lid:1,
      tail:Still.tail(0),px:-.9*l.x*(1-.4*work),py:-.8*l.y,dark,shade:1,laptop:deskProp,
      mask:rise<.97&&door?()=>vn(g,door):undefined,paired:true}
    const nub=(x,z,k=1,r=0)=>sn(g,x,z,k,dark,r)
    let palm
    view.round=cat=>{
      const pad=side=>{
        const a=cat.flat(cat.legs[side].paw)
        const grounded=1-y(body[side+'u'],12,24)
        a[0]+=(side==='fr'?1.4:-1.4)*grounded;a[1]+=7.2*grounded
        return a
      }
      if(rail){
        g.save();g.translate(rail.x,rail.sy);g.scale(rail.k,rail.k);g.translate(-114,-49)
        fr(g,{...l,arm:true},dark);g.restore()
      }
      if(card)Flow.item(g,'pageOut',-62,6,()=>{
        const {x,y:yc,show,offer,catchPage:k}=card
        is(g,-62,6,37*k,11*k,t,()=>{
          g.save();g.translate(x,yc);g.rotate(-.087*show+.12*offer)
          g.scale(.91+.09*offer,.91+.09*offer);Ea(g);g.restore()
        })
      })
      if(gear){
        const {a,x,py,angle,pickup}=gear
        g.save();Wn(g,70,2,32*magic,11*magic)
        if(id==='fish'&&pickup>0){
          g.translate(x+7,py+1);g.rotate(angle);g.scale(.92,.92)
          Ba(g)
        }else if(id==='brush'){
          g.globalAlpha*=y(a,.12,.39)*(1-y(a,1.15,1.34))
          g.translate(x+4,py+9);g.rotate(angle);Sa(g)
        }
        g.restore()
        if(id==='pat'){
          const k=j(a,.32,.56,1.22,1.53)
          if(k>.01){
            const [cx,cy]=cat.flat(cat.centre)
            const xx=cx-23,top=cy-98,tx=f(xx,cx-6,k),ty=f(top,cy-55+4*sin(15*a),k)
            const open=y(k,0,.4)
            us(g,ot([[xx,top,9*open],[f(xx,tx,.38),f(top,ty,.6),10*open],[tx,ty,14*open]]),dark,undefined,tx,ty)
            if(k>.71)hs(g,tx,ty)
            jt(g,xx,top,29*k,9*k,a)
          }
        }
      }
      for(const side of ['fl','fr']){
        const a=pad(side),amount=palms[side]||0
        if(side==='fl'&&lid<.93&&deskProp&&rise>.55)palm=a
        if(amount>.04&&(!deskProp||gear||rail||card&&side==='fr')){
          g.save()
          if(side==='fl'&&door?.w>8&&rise<.97)vn(g,door)
          if(side==='fl'&&gear)Wn(g,70,2,32*magic,11*magic)
          nub(a[0],a[1],amount,side==='fr'?-.17:.16)
          g.restore()
        }
      }
    }
    if(door&&door.w>6&&reach>.05){
      g.save();vn(g,door);It(g,body,view);g.restore()
      Tt(g,door,t,true)
    }else It(g,body,view)
    if(gear)jt(g,70,2,32*magic,11*magic,gear.a,true)
    if(palm&&!deskProp)nub(...palm,.75*(1-y(lid,.56,.83))*y(rise,.55,.87),.18)
    g.restore()
  }


  function So(i,t,o) {
    let {darkTheme:s,size:n,travel:a,memory:c}=o;
    let {l,p,m,mat}=o.frame||poseFrame(c,t,a);
    if(!i)return;
    if(o.attention && !a.away&&!a.dive){
      const d=R(o.attention);
      l={...l,x:f(l.x,.88,d*.7),y:f(l.y,-.71,d*.7)};
      m={...m,lookPitch:m.lookPitch+.12*d,lookYaw:m.lookYaw-.18*d,
        pose:ee(m.pose,{earL:.18*d,ku:1.5*d})};
    }
    if(o.atHome){
      const gate=a.aperture,land=a.landing||0,spring=a.leap||0,up=a.emerge||0
      const c=R(land+spring),r=R(spring+.31*land)
      const form={...D.sit,earL:m.pose.earL,earR:m.pose.earR,ear:m.pose.ear,
        hl:m.pose.hl+.1*a.lookBack,hp:m.pose.hp,hy:m.pose.hy,
        cu:66-11*land,ku:118-13*land+2*spring,hu:36-4*land+5*spring,
        flf:26+19*c,frf:26+14*c,flu:12+11*r,fru:12+16*spring,
        support:-2.3*land,lean:3*land,sink:.54*land,curl:.5*c}
      const d={x:0,y:34/.46,w:96*gate,h:34*gate}
      if(up>=1&&!gate)return
      i.scale(.46,.46)
      if(gate)Tt(i,d,l.t)
      i.save(); if(gate&&up>0)vn(i,d)
      // At 104 the ears are below the front edge of the door.
      i.translate(0,(36+104*up-12*spring+land)/.46)
      It(i,form,{yaw:Math.PI/2,lookYaw:(m.yaw-Math.PI/2)*(up+c)*.4,lookPitch:m.lookPitch,
        face:p.face,lid:1,px:-.9*l.x,py:-.8*l.y,dark:s,shade:1-gate,tail:Still.tail(0),tuck:up})
      i.restore()
      if(gate&&up>0)Tt(i,d,l.t,true)
      return
    }
    const d=n/96;
    i.scale(d,d)

    Flow.floorLight(i,l.work,-3.2*l.work,0,(1-a.aperture)*(1-a.emerge)*(1-.6*a.leap))
    if(!a.away)i.translate(0,l.full?-4:-12*l.work)
    let u = a.away ? 0.4 : l.full ? 0.44 : 0.529 - 0.009 * a.settle, h = a.away ? 36 / u : l.full ? 94 : 89;
    i.scale(u, u), i.lineCap = i.lineJoin = "round";

    if(mat>0)Flow.item(i,'mat',0,88,()=>wr(i,mat,l.t,s),true);
    let b = a.aperture, k = l.full && a.dive > 0, v = { x: k ? 20 * oi(m.yaw) : 0, y: h + (k ? 6 : 0), w: (l.full ? 96 : 91) * b, h: (l.full ? 35 : 28) * b };
    if (b && Tt(i, v, l.t), a.peek > 0) {
      di(i, l, a, m, p, s, h, v);
      return;
    }
    if ((a.dive >= 1 || a.emerge >= 1) && !b) return;
    let w = l.full ? -6 : 3;
    let g;
      let [B, z] = mt(Oe.f + Hn/2, 0, 0, Oe.yaw), H = xr(l.q, Oe.x + B, Oe.y + z, 80, 27);
      Tt(i, H, l.t);
      let U = b > 0 && (a.dive > 0.1 || a.emerge > 0);
      i.save(), U && vn(i, v), i.translate(0, h + 194 * a.emerge - 32 * a.leap), i.scale(1 + 0.055 * a.landing, 1 - 0.12 * a.landing), i.translate(0, -h), g = hi(i, l, a, m, p, s, H, o.deferEyes), i.restore(), U && Tt(i, v, l.t, true);
    if (a.dive || (i.save(), i.translate(0, w), hr(i, l, s), fr(i, l, s), dr(i, l, s), i.restore(), b || l.magic || l.knock || l.paper || l.headset || l.sliders)) return;

  }

  let active,typingAnchor
  function draw(g,id,seconds,{full=frameFull,dark=frameDark,attention=0,foldOnly=false,advance,curious=0,typingFrames}={}){
    if(!seatedIDs.has(id)&&id!=='play-home')throw RangeError('Unknown doko clip '+id)
    // The longest clip is 5.05s. Bound any stray wall-clock value before seeking.
    seconds=Number.isFinite(seconds)?R(seconds,0,6):0
    // Keep the motor's spring, gaze and both key contacts in phase across
    // the edit point. A genuine seek still samples only the requested clip.
    const target=id==='type'&&active?.id===id&&advance!=null
      ?active.frame+advance
      :Math.round(seconds*60)+Math.round((lead[id]||0)*60)
    if(!active||active.id!==id||active.frame>target)active=new Motor(id)
    const deskOnly=!full&&(id==='type'||id==='focus'||id==='check')
    while(active.frame<target){
      active.frame++
      active.tick(step,!deskOnly||active.frame===target||active.blink>0)
    }
    const {sampled,memory,travel,pose}=active
    let frame=foldOnly?{...pose,l:{...pose.l,paper:0}}:pose
    // Keep the same camera when focus or check creates a new motor.
    // A small nod follows the key travel. Never sample an unrelated head
    // turn or ear angle when filling a previously unseen cache cell.
    if(id==='type'&&!full&&pose.l.lid===1){
      const anchor=typingAnchor??={m:pose.m,bob:pose.l.bob,turn:pose.l.turn}
      const bob=anchor.bob+.12*Math.cos(24*active.time)
      frame={...frame,m:anchor.m,l:{...pose.l,bob,turn:anchor.turn}}
    }
    if(curious>0){
      // B085's asymmetric curious eyes follow the current blink, in the
      // same projected left/right order as the rest of the B clips.
      const face=pose.p.face.map((eye,i)=>{
        const blink=1-y(eye.h,4,ra("focus",1,0).h)
        return ys(eye,ra("curious",i?-1:1,blink),curious)
      })
      frame={...frame,p:{...pose.p,face}}
    }
    g.save()
    try{
      if(full&&id!=='play-home'){
        pairedBody(g,frame,dark,attention,id,seconds)
        return One.hits
      }
      headHit=undefined
      const options={size:96,darkTheme:dark,travel,memory,frame,attention,atHome:full}
      if(typingFrames){
        return typingFrames.draw(g,active.time,pose.p.face,pose.l.x,pose.l.y,deferEyes=>{
          So(g,sampled,{...options,deferEyes})
          return {hits:headHit,replay:Flow.typingPose()}
        })
      }
      So(g,sampled,options)
      return full?One.hits:headHit
    }finally{g.restore()}
  }
  // B085 at a lit keyboard. Keep the same opposed knob travel above the
  // lid. Both paws already have contacts, so omit the free-hand illustration.
  function deskSwitches(g,amount,t,dark){
    g.save()
    g.translate(0,-42)
    g.scale(.529,.529)
    frArt(g,{sliders:amount,t,arm:true},dark)
    g.restore()
  }
  return {draw,deskSwitches}
})()
;
const Quiet=(()=>{
  const {sin,cos,abs,PI,max}=Math,{lerp:L,ss,EYES:E,eyeMix:mix}=Rig
  const front=PI/2,CA=cos(Rig.CAM)
  // 每行是按到底的瞬间。两只爪交替，句末停一下看屏幕。
  const beats={
    focus:[.16,.31,.46,.59,.75,.92,1.07,1.28,1.94,2.10,2.26,2.39,2.54,2.72,2.97,3.13,3.29,3.47],
    think:[.16,.31,.45,.62,2.97,3.17,3.30,3.47],
    listen:[.16,.31,.46,.59,.75,.91,1.13,1.33,1.72,1.94,2.16,2.31,2.48,2.67,2.83,3.04],
    wait:[.16,.32,.51],
    answer:[.87,1.03,1.19,1.36,1.49,1.62,1.79,2.06,2.22,2.39,2.56],
    finish:[.16,.31,.45,.61,.99],
  }
  function draw(g,id,t,opt={}){
    const {dark,full}=opt
    const S=(a,b,q=t)=>ss((q-a)/(b-a))
    const arc=(a,b,c,d,q=t)=>S(a,b,q)*(1-S(c,d,q))
    const peak=(a,b,c,q=t)=>arc(a,b,b,c,q)
    const blink=(a,d=.21)=>arc(a,a+d*.34,a+d*.48,a+d)
    let pitch=-.089,turn=.362,tilt=.036,px=.53,py=-.45,eye=E.focus,lid=1
    let EL=0,ER=0,tail=0,hx=0,hy=0,back=0,near=0,far=0,reach=0
    const q=t
    const breath=sin((q+(id==='answer'?3.5:0))*PI/1.8)
    // 接触之前先伸腕再落爪。抬高可见的近爪，远爪从屏幕后交替接力。
    const rhythm=beats[id]||beats.focus
    for (let j=0;j<rhythm.length;j++){
      const x=q-rhythm[j],last=id==='finish'&&j===4
      if(x<-.26||x>.12)continue
      const h=last?peak(-.254,-.115,0,x)*1.00:peak(-.155,-.064,0,x)*(.82+.16*sin(j*1.7+1))
      const press=peak(-.025,.014,.094,x)
      if(j%2===0){
        near+=h-.091*press
        reach+=last?arc(-.24,-.058,.06,.38,x):0
      }else far+=h-.073*press
    }
    if(id==='focus'){
      const read=arc(1.23,1.45,1.68,1.98),line=arc(1.31,1.44,1.50,1.8)
      const review=arc(2.65,2.87,2.95,3.28)
      // 写完一行，眼神先从行尾折回去。
      px+=.24*arc(.12,.96,1.22,1.42)-1.11*line-.46*review
      turn-=.073*read+.04*review
      py+=.65*read+.31*review;pitch+=.069*read
      hx+=1.25*read;hy+=1.92*read-.68*review
      EL=.11*peak(1.48,1.62,1.85);lid-=blink(1.74,.169)
      tail=.23*peak(1.44,1.79,2.27)
    }
    if(id==='think'){
      const stop=arc(.53,.92,2.55,2.93),inspect=arc(.80,1.24,2.24,2.74)
      const drift=arc(.95,1.09,2.12,2.36),angle=arc(1.13,1.64,2.28,2.83)
      const decide=peak(2.38,2.69,3.11)
      near+=.70*arc(.66,.86,1.17,1.54)
      px-=.73*stop+.78*drift;py+=.73*stop+1.12*drift
      turn-=.36*inspect+.22*angle;pitch+=.17*inspect-.083*decide
      tilt-=.223*angle;hx-=3.4*angle;hy-=2.65*inspect-1.62*decide
      back=.77*inspect
      eye=mix(E.focus,Rig.eyeFlip(E.curious),.80*angle)
      lid-=.30*peak(.56,.8,1.14)+blink(2.22,.28)
      ER=.32*arc(1.28,1.53,1.72,2.31);EL=-.12*inspect
      tail=.88*peak(1.09,1.72,2.43)
    }
    if(id==='listen'){
      // 耳朵先偏过来，爪子照敲。眼神晚半拍瞟一眼，再立耳。
      const ear=arc(.36,.55,1.29,2.05),glance=arc(.72,.89,1.52,1.79),head=arc(.84,1.27,1.66,2.12)
      ER=.53*ear-.15*peak(.54,.75,.98)+.24*peak(1.94,2.08,2.39)
      EL=-.11*head;tilt-=.12*head
      pitch+=.066*head;turn-=.68*head
      hx-=2.59*head;hy-=.88*head
      eye=mix(E.focus,E.alert,.65*glance)
      px-=1.39*glance;py+=.69*glance
      lid-=blink(1.74,.18);tail=.45*peak(.82,1.14,1.75)
    }
    if(id==='wait'||id==='answer'){
      // 回应的起点取等待的落点。
      const reply=id==='answer',base=reply?1:arc(.66,1.07,5,6)
      const eyes=reply?1-S(.33,.53):S(.51,.79)
      const face=reply?1-S(.38,.80):S(.70,1.14)
      const pause=reply?1-S(.43,.93):S(.90,1.40)
      const nod=reply?peak(.26,.56,.94):0
      const ask=reply?0:arc(1.83,2.10,2.42,2.96)
      turn-=.438*face;pitch+=.27*face-.145*nod;tilt-=.112*pause+.061*ask
      hx-=2.81*face;hy-=4.94*face-3.17*nod+.91*ask
      back=face
      px-=.85*eyes;py+=.93*eyes
      eye=mix(E.focus,E.ask,.76*eyes)
      EL=-.10*pause+.18*ask;ER=.092*pause-.15*ask+(reply?.35*peak(.05,.19,.54):0)
      lid-=reply?blink(.25,.28):blink(2.30,.31)
      tail=.55*base*(reply?1-S(.04,.79):S(1.16,1.68))-.22*nod
    }
    if(id==='finish'){
      const stroke=peak(.85,1.05,1.32)
      const look=S(1.20,1.5),lift=S(1.29,1.77)
      const smile=S(1.69,1.98),proud=arc(1.60,2.09,2.48,3.33),soften=S(2.55,3.38)
      reach=max(reach,arc(.74,.89,1.11,1.48))
      near+=.36*arc(1.06,1.23,1.39,1.72)
      py+=.85*look-.19*stroke;px-=.68*look
      pitch+=.228*lift+.064*proud-.082*stroke
      turn-=.407*lift;tilt+=.13*proud-.052*soften
      hx-=2.26*lift;hy+=1.73*stroke-3.45*lift-2.28*proud+1.48*soften
      eye=mix(mix(E.focus,E.alert,.68*look),E.smile,smile)
      lid-=.84*peak(1.68,1.816,2.04)
      EL=.12*stroke-.12*proud+.14*soften;ER=.115*soften
      tail=peak(1.23,1.96,3.23);back=.95*lift-.32*soften
    }


    hy-=.56*breath
    tilt+=.011*breath
    const scale=full?.4:.52
    const pose={...Rig.POSE.sit,hl:tilt,earL:EL,earR:ER,cf:17-back*3,cu:62+back*2+1.3*breath,
      kf:27-back*2+hx*1.7,ku:111-hy*2.5,flf:60,frf:60+5*reach,
      flr:-19,frr:24+5*reach,flu:14.5+10.5*far,fru:14.5+11.1*near,tl:1.03}
    const view={scale,yaw:front-turn,lookPitch:pitch,eye,px,py,lid,shadow:0,edge:dark?(full?3:2.65):0,dpr:2}
    g.save()
    if(full){
      g.translate(-15,28)
      view.yaw=front-.88;view.lookYaw=.88-turn
      if(Seat.active()&&['listen','wait','answer','finish'].includes(id)){
        // 腕部先折，再落在键面；每组最后一击才带动肩。眼神、眨眼和耳朵与头像共享。
        pose.frr=27+3*reach;pose.flr=-17
        pose.frf=55-1.7*near+9*reach;pose.flf=58-1.7*far
        pose.fru=18.65+15*near;pose.flu=18.65+14*far
        pose.cf=19;pose.cu=63+.48*breath
        pose.kf=28;pose.ku+=3
        if(id==='listen'){
          const wait=arc(1.31,1.48,1.64,1.72),chest=arc(.98,1.43,1.68,2.14)
          const returnToTask=peak(1.78,2.03,2.37)
          pose.cf-=4*chest-4*returnToTask;pose.cu+=5.8*chest-2*returnToTask
          pose.lean=6*chest;pose.support=5*wait
          pose.kf-=4*chest-4*returnToTask;pose.ku+=6*chest-4*returnToTask
          pose.hl-=.04*chest
          pose.frf-=5*wait;pose.fru+=13*wait
          pose.curl=.49*peak(.94,1.27,2.01)
          view.lookPitch+=.064*chest
        }else if(id==='wait'||id==='answer'){
          const reply=id==='answer'
          const brace=reply?1-S(.44,.86):S(.62,1.26)
          const support=reply?1-S(.39,.82):S(.52,.89)
          const incline=reply?0:arc(1.93,2.27,2.52,3.11)
          const dip=reply?peak(.28,.59,.91):0
          const lift=reply?arc(.3,.57,.65,.86):arc(.49,.71,.87,1.22)
          pose.cf-=6*brace-3*incline-5*dip;pose.cu+=6*brace-4*dip
          pose.kf-=5*brace-3*incline-6*dip;pose.ku-=2*incline+3*dip
          pose.lean=4*brace+3*incline;pose.support=3.8*support
          pose.fru+=10*lift;pose.frf-=6*support
          pose.flf+=2*support
          pose.curl=.51*tail+.27*incline-.36*dip
        }else{
          const hit=peak(.85,1.02,1.29),sit=S(1.33,1.98),chest=arc(1.59,2.0,2.48,3.27)
          const release=S(2.37,3.32),fold=arc(1.32,1.59,1.73,1.98)
          pose.cf+=6*hit-5*sit;pose.cu+=6*sit+3*chest-4*hit-4*release
          pose.kf+=5*hit-5*sit;pose.ku-=3*hit+4*release
          pose.fru+=6*fold;pose.frf-=6*S(1.27,1.97)
          pose.flu+=4*peak(2.31,2.53,2.93);pose.flf-=4*S(2.31,2.91)
          pose.support=4*reach+3*fold
          pose.lean=-5*chest;pose.curl=.77*peak(1.45,2.31,3.39)
        }
        view.scale=.442
        view.workArm=(c,pr,legs)=>{
          for (const name of ['fl','fr']){
            const tip=pr(legs[name].toe)
            Rig.mitt(c,{...Rig.THEME,edge:'#545c6f'},tip[0],tip[1],.78,name==='fr'?-.095:.093)
          }
        }
      }
      view.shadow=.135;view.lap={k:1,open:1,f:42,yaw:deskModel.bodyYaw}
      view.tail=Array.from({length:18},(_,i)=>{
        const z=i/17,curl=ss((z-.42)/.58)
        return [3.67-.46*z-(.34*tail+.047*breath)*curl,.43+z*2.79-.015*tail*curl,0]
      })
      Rig.draw(g,pose,view)
    }else{
      Flow.floorLight(g,1,-3.2+hx*.31)
      g.save();g.translate(-8+hx,-8+hy+118*CA*scale)
      Rig.draw(g,{...pose,kf:0,ku:118},{...view,working:true,only:'head'});g.restore()
      g.translate(-11.1,29.1);g.scale(.529,.529)
      const skin={...Rig.THEME,edge:dark?'#fff':'transparent'}
      Rig.desk(g,skin,{yaw:deskModel.headYaw,f:22,k:1,open:1},at=>{
        const left=at(30,16,deskModel.far),right=at(26+reach*5,16,deskModel.near+reach*7)
        Rig.mitt(g,skin,left[0],left[1]-10.5*far,1,-.057*far)
        Rig.mitt(g,skin,right[0],right[1]-10.8*near,1,-.102*near)
      })
    }
    g.restore()
  }
  return {draw}
})()

;

  return {Flow,One,Seat,Rig,Acts,createPlay,Lull,Still,Feline,Office,Alt,Quiet,Signature,lowerPaws,setFrame}
}
