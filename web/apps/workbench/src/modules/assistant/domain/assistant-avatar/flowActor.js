import { keyboardStrip, TypingFrames } from "./typingFrames.js";
import { lightCoat } from "./coatLight.js";
import { createRig, clips } from "./flowRig.js";
import { observeInput, playFrame } from "./flowInput.js";
import { Timeline } from "./flowTimeline.js";

const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const mix=(a,b,w)=>a+(b-a)*w;
const typing=new Set(["B055","B020","B056"]);
// Work under way. Its opening, a wait, an answer and every ending are other takes.
const settled=new Set([...typing,"A007","A047"]);

const none={eye:0,gaze:0,head:0,blink:0};
// A quarter of a CSS pixel, half a dot of a sharp screen.
const FLOAT_STEP=.25;
// The doorway is clear of the open lid. Both canvases share this mark
// until the cat is through, even if the task changes during the leap.
const center={x:0,y:0};
function doorway(station,width){
  if(!station||!width)return center;
  // The browser's second screen moves the whole keyboard to the left.
  const hinge=station.e*286/width-143;
  return {x:clamp(hinge-24,-85,-33),y:-7};
}

// How much of the live director's face the current take lets through.
function influence(p,scene,clicked,card,still){
  if(still||scene.quiet)return none;
  const id=p.motionId, atRest=id==="cat-idle";
  const eyesOnly=scene.native && id.startsWith("face-") && id!=="face-15";
  const nativeEyes=(id==="wink"||id==="wide")&&typing.has(scene.key);
  const finishing=(id==="cat-finish"||id==="done")&&["N13","B057"].includes(scene.key);
  const strength=finishing?.22:nativeEyes?.6:card?1:clicked||eyesOnly?.82:scene.native&&!atRest?.38:
    !scene.gesture&&id.startsWith("face-")?.58:0;
  return {
    eye:strength, blink:scene.native||strength?1:0,
    gaze:scene.native||card||clicked?strength:0,
    head:typing.has(scene.key)||finishing?0:strength,
  };
}

// Retarget the live director's eye opening, asymmetry, tilt, joy, gaze and
// spring to the black cat. New task gestures own the joints and contact points.
function expression(p,{eye:strength,gaze,head,blink:lids}){
  if(!strength&&!lids)return;
  return ({eye,pose,view})=>{
    const e={};
    for(let i=0;i<2;i++){
      const src=p.eyes[i],joy=src.joy;
      const width=mix(clamp(src.w*.88,12,31),32,joy);
      const height=mix(clamp(src.h*.8,5,40),10.4,joy);
      const blink=mix(1,clamp(src.h/12,.16,1),lids);
      e["w"+i]=mix(eye["w"+i],width,strength);
      e["h"+i]=mix(eye["h"+i],height,strength)*blink;
      e["t"+i]=mix(eye["t"+i],src.tiltDeg*(1-joy),strength);
      e["b"+i]=mix(eye["b"+i],13*joy,strength)*blink;
    }
    if(gaze) {
      e.px=mix(eye.px,clamp(p.gx*2,-1,1),gaze);
      e.py=mix(eye.py,clamp(p.gy*2,-1,1),gaze);
    }
    if(!head)return {eye:e};
    return {eye:e, pose:{hl:(pose.hl||0)+p.lean*.36*head},
      view:{lookYaw:(view.lookYaw||0)+p.gx*.14*head,lookPitch:(view.lookPitch||0)-p.gy*.12*head}};
  };
}

// One continuous gesture, even across a typing loop or a change of tool.
// The eyes lead the head. A quick pass only catches the ear, never the prop.
function respond(control,pointed,atDesk,dt,base){
  const ease=(v,to,tau)=>mix(v,to,1-Math.exp(-dt/tau));
  const call=pointed==="call",settings=pointed==="settings";
  control.call=ease(control.call,+call,.105);
  control.settings=ease(control.settings,+settings,.116);
  const slide=atDesk&&settings&&control.settings>.76;
  control.slide=clamp(control.slide+(slide?dt:-dt)/.32,0,1);
  control.phase=control.slide?control.phase+dt:0;
  const c=control.call,s=control.settings;
  if(c+s<.002)return base;
  return input=>{
    const live=base?.(input);
    const eye={...input.eye,...live?.eye},pose={...input.pose,...live?.pose};
    const view={...input.view,...live?.view};
    const glance=clamp(s+.48*c,0,1);
    return {
      eye:{...live?.eye,px:mix(eye.px,-.65,glance),py:mix(eye.py,.42,glance)},
      pose:{...live?.pose,earL:(pose.earL||0)-.28*c,earR:(pose.earR||0)+.08*c,
        hl:(pose.hl||0)+.055*c-.10*s},
      view:{lookYaw:(view.lookYaw||0)-.07*glance,lookPitch:(view.lookPitch||0)+.21*glance},
    };
  };
}

// Two live rail mounts in one commit share the last drawing, never the
// conversation state. The loading shell has no actor to hand over.
let predecessor=null;

export class FlowActor {
  rig=createRig();
  timeline=new Timeline();
  control={call:0,settings:0,slide:0,phase:0};
  now=0;typed=-100;writing=-100;dragging=false;miss=-100;clickUntil=-1;
  free=false;fast=false;settled=false;easing=false;browsing=false;pointer={x:0,y:0,in:false};
  typing=false;halfRate=false;skipped=0;
  tag="";face=none;before=null;sceneKey="";sceneAt=0;
  get playing(){return !!this.stage||this.departAt!=null;}
  constructor(canvas,hero,recall,onTrip,wake) {
    this.wake=wake;
    this.onTrip=onTrip;
    this.canvas=canvas;this.recall=recall;
    if(hero){
      this.unobserve=observeInput(canvas,this);
      this.before=predecessor;predecessor=null;
    }
  }
  dispose(){
    if(this.unobserve&&!this.stage&&this.stamp!=null){
      const {rig,now,stamp,canvas:{width,height}}=this;
      const last=predecessor={rig,now,stamp,width,height};
      queueMicrotask(()=>{if(predecessor===last)predecessor=null;});
    }
    this.unobserve?.();
    this.stage?.remove();this.stage=null;this.parkedDesk=null;this.parkedAt=null;this.parkedPaint=null;
  }
  // Drawn joints and props are stored in canvas pixels.
  inherit(){
    const {before,canvas}=this;
    this.before=null;
    if(!before||before.width!==canvas.width||before.height!==canvas.height)return;
    this.rig=before.rig;this.now=before.now;this.stamp=before.stamp;
    this.grid={width:before.width,height:before.height};
  }
  /** One tag is one take. Inside it nothing blends unless its clock jumps. */
  follow(key,at,dt){
    const step=at-this.sceneAt;
    if(key===this.sceneKey&&(step<-2.5*dt-.03||step>dt+.07))this.rig.Flow.cut();
    this.sceneKey=key;this.sceneAt=at;
  }
  /** A new take blends from the drawn face already. Within one take, ease. */
  blendFace(goal,dt,at){
    this.easing=false;
    if(at!==this.tag||goal===none&&this.timeline.previous.still){this.face=goal;return;}
    const k=1-Math.exp(-dt*20), was=this.face, next={};
    for(const part in goal){
      next[part]=Math.abs(goal[part]-was[part])<.004?goal[part]:mix(was[part],goal[part],k);
      if(next[part]!==goal[part])this.easing=true;
    }
    this.face=next;
  }
  recallFromEscape(){
    this.recall(true);
  }
  // The parked computer is kept in the pixels of the canvas it left from. Rescale it to the
  // current backing store when another screen or page zoom resizes the canvas.
  parked(canvas){
    const v=this.parkedDesk,at=this.parkedAt;
    if(!v||!at||!at.width||!at.height||at.width===canvas.width&&at.height===canvas.height)return v;
    const r=canvas.width/at.width,q=canvas.height/at.height;
    return {...v,a:v.a*r,b:v.b*q,c:v.c*r,d:v.d*q,e:v.e*r,f:v.f*q};
  }
  /** Moves the clock on by time that passed without a drawing, and counts on from here. */
  advance(seconds){
    this.now+=seconds;this.stamp=performance.now();
    // Keep the elapsed key strokes for the motor even when the next draw is woken early.
    if(this.typing)this.skipped+=seconds;
  }
  get waiting(){return this.settled&&this.sceneKey==="N11";}
  /** Whether the director's blinks show in the last drawing. */
  get blinks(){return this.face.blink>0;}
  /** Seconds until a settled cat has floated far enough for the eye to notice. */
  floatsFor(){
    return this.sceneKey==="idle"?this.rig.Lull.floats(this.now,FLOAT_STEP):Infinity;
  }
  react(key,options={}){
    this.wake();
    this.gesture={key,at:this.now-(options.start||0),...options};
  }
  clicked(motion){
    this.gesture=null;
    this.clickUntil=this.now+(motion==="cat-hello"?1.55:1.9);
  }
  enter(){
    if(this.free&&!this.gesture&&this.clickUntil<this.now)this.react("B013");
  }
  canInvite(){
    if(this.playing||this.dragging||performance.now()<=(this.ignoreInviteUntil||0)||
      this.now-this.typed<=1.1||this.now<=this.clickUntil)return false;
    return this.free?!this.gesture||this.gesture.key==="B013":settled.has(this.sceneKey);
  }
  /** Whether a point of the page lies on the head as last drawn, ears included and the computer not. */
  overHead(clientX,clientY){
    if(this.playing)return false;
    const {canvas}=this,box=canvas.getBoundingClientRect();
    if(!box.width||!box.height)return false;
    return this.rig.Flow.overHead((clientX-box.left)*canvas.width/box.width,(clientY-box.top)*canvas.height/box.height);
  }
  reply(kind){
    // A cat at work answers in words only. Its paws stay on the keys.
    if(this.free)this.react(kind==="invite"?"A089":kind==="yes"?"B017":"A085");
  }
  draw(pose,f) {
    if(this.before)this.inherit();
    const {canvas,rig}=this;
    const {Flow,One,Lull,Feline,Office,Alt,Quiet}=rig;
    const time=performance.now(), dt=clamp((time-(this.stamp??time-16))*.001,0,.085);
    this.stamp=time;
    this.now+=dt;
    const elapsed=dt+this.skipped;
    this.skipped=0;
    const wasTyping=this.typing;
    this.typing=false;
    // The hero is given frames right after its form was changed. Until they
    // arrive it keeps the drawn form, so that the change is seen, not skipped.
    if(this.unobserve&&this.full!=null&&!f.still&&!f.active)f={...f,full:this.full};
    this.full=f.full;
    this.onHomePage=!!f.onHomePage;
    const {full,dark}=f,mode=full?"full":"head";
    // A retiring settings card can finish its own take, never start another one.
    if(f.card&&(f.inviting||f.pointedControl==="call"||!f.showing&&this.sceneKey!=="B082")){
      f={...f,card:undefined,showing:false};
    }
    const scene=this.timeline.choose(this,pose,f);
    const {key,t}=scene;
    // What the cat is at, also while the conversation is briefly unreadable.
    const {activity,signal}=this.timeline.previous;
    const opt={full,dark,dx:scene.dx,dy:scene.dy,foldOnly:scene.foldOnly,attention:0};
    const g=canvas.getContext("2d",{willReadFrequently:true});
    const d=canvas.width/286;
    const drewAt=this.grid;
    this.grid={width:canvas.width,height:canvas.height};
    const resized=!!(drewAt&&(drewAt.width!==canvas.width||drewAt.height!==canvas.height));
    const play=f.playing&&!f.still&&f.active;
    if(!play)this.departAt=null;
    if((!f.active||f.still)&&this.stage){
      this.stage.remove();this.stage=null;this.parkedDesk=null;this.parkedAt=null;this.parkedPaint=null;this.onTrip(false);this.recall();
    }
    // Keep the laptop stationary at home while doko leaves to play.
    if(play&&!this.stage&&this.departAt==null){
      this.parkedDesk=Flow.station;
      this.parkedAt=drewAt??this.grid;
      this.door=full?center:doorway(this.parkedDesk,this.parkedAt.width);
      this.fold=0;
      this.parkedPaint=null;
      this.departAt=this.now+Flow.depart;
    }
    const leaving=play&&!this.stage&&this.now<this.departAt;
    const away=play&&!leaving||!!this.stage;
    const clicked=this.now<this.clickUntil;
    this.browsing=!!(activity==="browsing"&&f.monitor&&!away&&!leaving&&
      !f.wearing&&signal?.ready!==false);
    this.fast=!!(play||away||key!=="idle"||Flow.moving||clicked);
    this.settled=false;
    if(f.reduced||resized&&!away&&!leaving)Flow.reset();
    const frameName=away?"play":leaving?"depart":key;
    if(canvas.dataset.flowScene!==frameName)canvas.dataset.flowScene=frameName;
    const tag=leaving?"play/stand":key+"/"+(typing.has(key)?0:scene.cycle??0)+(this.browsing?"/browser":"");
    // A card still on its way out no longer owns the face of a cat at work.
    const card=key==="B082"&&f.card;
    let live=null;
    if(away)this.sceneKey="";
    else{
      // B055 occupies a two-second slot, but at 24 radians per second
      // the paws do not land in phase at the end of that slot.
      const at=key==="B055"?t+(scene.cycle||0)*clips.B055.duration:t;
      if(key==="B055"&&key===this.sceneKey&&at>=this.sceneAt&&at-this.sceneAt<=elapsed+.07){
        opt.advance=Math.round(at*60)-Math.round(this.sceneAt*60);
      }
      this.follow(key,at,elapsed);
      this.blendFace(influence(pose,scene,clicked,card,f.still),elapsed,tag);
      live=expression(pose,this.face);
    }
    const desk=settled.has(key);
    const enabled=f.hero&&f.active&&!f.still&&!f.reduced&&!away&&!leaving&&
      !f.wearing&&!f.inviting&&(desk||this.free&&!f.card);
    const control=this.control,pointed=enabled?f.pointedControl:undefined;
    // Switching directly between buttons eases both responses from the
    // current pose. Neither gesture owns the keyboard clock.
    if(!enabled)control.call=control.settings=control.slide=0;
    live=respond(control,pointed,desk,dt,live);
    if(control.call+control.settings>.002)this.fast=true;
    if(desk&&control.settings>.002)opt.curious=control.settings;
    const uninterrupted=f.hero&&f.active&&!f.still&&!f.reduced&&!away&&!leaving&&!clicked&&
      !f.inviting&&!f.card&&!f.pointedControl&&!this.dragging&&control.call+control.settings<=.002;
    const keyboard=uninterrupted&&typing.has(key)&&!this.browsing&&!f.wearing&&!f.headset&&f.signal?.ready!==false;
    this.halfRate=uninterrupted&&(f.wearing||!!f.headset||this.browsing||key==="A007"||key==="A047");
    if(!keyboard||full||!this.frames?.matches(canvas,dark,f.coat))this.frames=null;
    this.tag=tag;
    rig.setFrame(full,dark,live,f.coat);
    g.setTransform(1,0,0,1,0,0);
    if(!this.stage)g.clearRect(0,0,canvas.width,canvas.height);
    g.setTransform(d,0,0,d,143*d,canvas.height/2);
    Flow.begin(g,time,mode,away);
    g.save();
    try{
      if(away){
        Lull.quiet();
        this.play??=rig.createPlay();
        if(!this.stage)this.onTrip(true);
        if(!play&&!this.returning&&(!scene.desk||!this.parkedDesk))this.door=center;
        if(!playFrame(this,canvas,dt,dark,play,!!this.parkedDesk&&!scene.desk)){
          // Repaint only on a change. If work ended out of sight, put the
          // laptop away before the cat comes back through the door.
          if(this.parkedDesk){
            const painted=this.parkedPaint;
            if(!scene.desk||this.fold||!painted||painted.desk!==this.parkedDesk||painted.width!==canvas.width||
                painted.height!==canvas.height||painted.dark!==dark){
              g.save();g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,canvas.width,canvas.height);g.restore();
              // Close in the time it takes to open the return portal. A
              // quick reversal picks up the hinge where it actually is.
              this.fold=Math.max(0,this.fold+(scene.desk?-2:2)*dt);
              const desk=this.parked(canvas);
              const shown=this.fold?Flow.foldStation(desk,this.fold):desk;
              if(shown.k<=.004){this.parkedDesk=null;this.parkedPaint=null;return;}
              Flow.drawStation(g,shown);
              this.parkedPaint={desk:this.parkedDesk,width:canvas.width,height:canvas.height,dark};
            }
          }else{
            this.parkedPaint=null;
          }
          return;
        }
        this.stage.remove();this.stage=null;this.departAt=null;this.returning=false;this.parkedPaint=null;
        this.onTrip(false);
        // The top clear was skipped while the stage was up. Clear once before painting landing.
        g.save();g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,canvas.width,canvas.height);g.restore();
        // A new request during landing belongs to the next trip. Finishing
        // an old animation must not switch off the new one.
        Flow.begin(g,time,mode,false);Flow.scene("played-return");
        if(this.parkedDesk&&scene.desk){
          const desk=Flow.foldStation(this.parked(canvas),this.fold);
          Flow.drawStation(g,desk);
          Flow.keepStation(desk);
        }
        this.parkedDesk=null;this.parkedAt=null;
        g.translate(this.door.x,this.door.y);
        this.hits=rig.Still.rest(g,full,dark);
        // Still reports local points. Hit testing uses rail coordinates.
        if(!full)for(const p of [this.hits.head,this.hits.earL,this.hits.earR]){
          p[0]+=this.door.x;p[1]+=this.door.y;
        }
        return;
      }
      Flow.scene(tag);
      // Keep the entrance at full speed. Once seated, sample even the
      // internal focus/check transitions on the keyboard clock.
      this.typing=keyboard&&(wasTyping||!Flow.moving);
      if(this.typing&&!full&&key==="B055"&&!Flow.moving){
        this.frames??=new TypingFrames(canvas,dark,f.coat);
        opt.typingFrames=this.frames;
      }
      const shift=Flow.deskSpace(g,this.browsing?1:0);
      if(leaving)g.translate(this.door.x,this.door.y);
      // The second screen grows from its foot and folds away behind the cat.
      if(this.browsing)Flow.item(g,"screen",37,20,()=>f.monitor(g,pose.beat,dark),true);
      if(shift){
        g.translate(-46*shift,5*shift);
        g.scale(1-.12*shift,1-.12*shift);
      }
      if(scene.native&&pose.scaleY!==1){
        const y=clamp((1-pose.scaleY)*200,-6,6);
        g.translate(0,y*(full?.34:1));
        g.scale(pose.scaleX,pose.scaleY);
      }
      const c=clips[key];
      let hits;
      if(!c){
        const rest=Lull.pose(this.now,mode,f.still);
        hits=full?One.reply(g,0,dark,rest.posture):Feline.draw(g,"idle",0,{dark,rise:rest.rise});
      }else{
        Lull.leave(this.now,mode,f.still);
        const renderer=c.tag==="B"?Alt:c.tag==="N"?Quiet:c.animal?Feline:Office;
        hits=renderer.draw(g,c.id,t,opt);
      }
      if(hits?.head&&Array.isArray(hits.head))this.hits=hits;
      if(full&&One.hits)this.hits=One.hits;
      const {slide,phase}=control;
      if(enabled&&slide>0)Alt.deskSwitches(g,slide*slide*(3-2*slide),phase,dark);
      if(f.headset && this.hits?.head && !leaving){
        const [x,y]=this.hits.head;
        g.save();g.translate(x,y);g.scale(full?.25:.316,full?.25:.316);
        f.headset.draw(g,dark,f.still);
        g.restore();
      }
    }finally{
      g.restore();Flow.finish();
      if(dark&&!this.stage&&!opt.typingFrames){
        if(this.typing&&!full)lightCoat(g,f.coat,...keyboardStrip(canvas));
        else lightCoat(g,f.coat);
      }
      if(Flow.moving)this.fast=true;
    }
    // Without a new input only the floating head changes, until the director blinks or moves on.
    const eyesOpen=pose.motionId==="cat-idle"&&pose.eyes.every(eye=>eye.h>=12);
    const posed=key==="idle"?scene.quiet||scene.native&&eyesOpen
      :key==="N11"&&t>=clips.N11.duration&&!this.face.eye&&!this.face.blink;
    // An unreadable conversation holds its scene for a time that only the timeline knows.
    this.settled=!!(f.hero&&f.active&&!f.still&&f.signal?.ready!==false&&posed&&!this.easing&&!Flow.moving&&!clicked&&!leaving&&
      !f.headset&&!f.card&&!this.dragging&&control.call+control.settings<=.002);
  }
}
