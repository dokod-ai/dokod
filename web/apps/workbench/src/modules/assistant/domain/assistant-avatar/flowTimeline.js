import { clips } from "./flowRig.js";

// Let the director pick from the quiet movements. The livelier six reactions
// remain available through an actual user interaction.
const ambient = {
  "cat-idle":"idle", "cat-sleeping":"A090", sleeping:"A090",
  "face-0":"B001", "face-2":"B006", "face-15":"A090", wink:"A085",
};
const direct = {
  ...ambient, "cat-hello":"A084", "cat-listening":"A089", listening:"A089",
  "face-3":"B017", "face-4":"A087", "face-10":"A005",
};
const working = new Set(["thinking","searching","browsing","executing","editing",
  "orchestrating","creating","planning","responding","working"]);
const isWork = activity => working.has(activity);
// Unnumbered artwork IDs are not approvals. In particular Office.listen and
// Quiet.listen are different takes. Only an exact, selected number may play.
const handoff = (key,t,extra={}) => Object.hasOwn(clips,key)
  ? {key,t:Math.max(0,Math.min(t,clips[key].duration)),...extra}
  : {key:"idle",t:0,...extra};
const clock = (key,t,period) => handoff(key,t%period,{cycle:Math.floor(t/period)});

// A missed push or a returning tab makes the open conversation unreadable for
// a round trip. Nothing happened to the job, so the cat stays at it that long.
// A Run known to be going stays until the page gives up on catching up (15s).
// Neither limits a task elsewhere: `tool` of an unreadable signal names the work
// known apart from the conversation, and that lasts exactly as long as it is named.
const unread = 1.2, unreadRun = 15.5;
const facts = ["run","pending","waiting","delivered","failed","canceled","stopping"];
const unchanged = (a,b) => a.activity===b.activity &&
  facts.every(key => (a.signal?.[key]||"")===(b.signal?.[key]||""));
// No frame follows by itself while covered, hidden or without the animation lease.
const parked = f => !!f.still||f.active===false;

export class Timeline {
  motion=""; motionAt=0; changed=0; started=0; deskAt=0;
  deskRun=""; closing=null; answering=-100; fileAt=-100; unreadAt=null;
  pendingAt=-100; lastDelivery=""; settingsAt=-100; settingsOut=-100; settingsLength=0;
  choose(host,pose,f) {
    const {now:t}=host, old=this.previous;
    const away=!parked(f)&&!!(f.playing||host.stage);
    if(f.signal?.ready===false && old?.signal && old.signal.ready!==false &&
        f.signal.thread===old.signal.thread){
      this.unreadAt??=t;
      const going=old.signal.run&&(isWork(old.activity)||old.signal.waiting);
      // A stop asked for here is known all the same. It ends the job at once, and
      // an ending that has begun is played out, also when the stop settles unread.
      const stopped=!!f.signal.stopping;
      const ending=!!this.closing && this.closing.kind!=="delivery";
      const elsewhere=isWork(f.signal.tool);
      const recent=t-this.unreadAt<(going?unreadRun:unread);
      // Only a task elsewhere was at work, and it is no longer named: a real end.
      const over=!elsewhere&&!going&&!old.signal.pending&&isWork(old.signal.tool);
      if(stopped||ending||recent||elsewhere){
        // Once the conversation's own job is out, just the work elsewhere remains.
        const tool=elsewhere?f.signal.tool:"idle";
        f=stopped||ending||over||!recent
          ? {...f,activity:tool,signal:{...old.signal,tool,runningCount:elsewhere?f.signal.runningCount:0,
              run:"",pending:false,submitting:false,waiting:false,delivered:"",stopping:stopped||old.signal.stopping}}
          : {...f,activity:old.activity,signal:old.signal};
        // A receipt needs the live transcript. Only its prop is given up here.
        if(this.closing?.kind==="delivery")this.closing=null;
      }
    }else this.unreadAt=null;
    const sig=f.signal||{}, a=f.activity;
    const landed=this.away&&!away;
    const switched=!!old && (sig.thread!==old.signal?.thread || sig.ready!==old.signal?.ready);
    const parks=parked(f), wasParked=!!old&&parked(old);
    // Whatever changed out of sight is only joined. A half finished move, a
    // prop on its way out or a closed eye cannot stay up without frames, so it
    // settles as they stop. Work simply pauses at the desk.
    const passing=!!(this.closing||host.gesture) || !isWork(a) &&
      !!(host.rig?.Flow.moving||a==="idle"&&this.motion!=="cat-idle");
    const missed=!!old && !switched && (parks||wasParked) &&
      (!unchanged(old,f) || !wasParked&&passing);
    this.away=away;
    const fresh=!old||switched||landed||missed;
    // Catching up replaces the baseline of the same conversation. It contains no
    // new events, but the job, the desk and their clocks are still the same. Only a
    // stop still under way is news, unless its ending has been shown already.
    const resync=!fresh && sig.syncRevision!==old.signal?.syncRevision;
    const prev=fresh?{}:resync?{...sig,stopping:old.signal?.stopping}:old.signal||{};
    const work=isWork(a), waiting=a==="waiting"&&(!f.signal||sig.waiting);
    const before=!fresh&&isWork(old.activity);
    const changed=fresh || old.activity!==a;
    if(!away){
      if(parks&&old&&fresh)host.rig?.Flow.reset();
      else if(fresh||resync&&!(before&&work)||wasParked&&!parks)host.rig?.Flow.cut();
    }
    const stage=fresh?Infinity:t-(host.typed??-100);
    this.previous=f;
    if(resync)this.lastDelivery=sig.delivered||"";
    if(fresh){
      this.closing=null;this.answering=this.fileAt=-100;
      this.lastDelivery=sig.delivered||"";this.resume=0;
      this.accepted=false;this.switched=work;this.started=t;
      this.joining=!!(switched&&work&&sig.run&&!landed&&sig.thread!==old.signal?.thread);
      this.motion="";this.pendingAt=this.settingsAt=this.settingsOut=-100;
      host.gesture=null;host.dragging=false;host.painted=false;host.miss=host.typed=host.writing=host.clickUntil=-100;
      if(landed){
        // Join what is happening now, without replaying the start of a job.
        this.started=t-4;
      }
      this.deskAt=this.started;
    }
    if(away || sig.ready===false){
      this.closing=null;this.lastDelivery=sig.delivered||"";
      host.free=false;host.gesture=null;
      // The travelling cat has no props. The desk at home still belongs to
      // the current run (including a real wait), never to the departure.
      return handoff("idle",0,{desk:sig.ready!==false&&!f.wearing&&(work||waiting)});
    }
    if(this.motion!==pose.motionId){this.motion=pose.motionId;this.motionAt=t;}
    if(changed)this.changed=landed&&waiting?t-3.5:t;
    // A draft is editor state, never a job. Acknowledge a newly added file
    // once with an ear lift. Restoring, removing and switching drafts stay quiet.
    const draft=sig.draftAttachments??0, priorDraft=prev.draftAttachments??0;
    if(!fresh && draft!==priorDraft){
      this.fileAt=draft>priorDraft && a==="idle" && old.activity==="idle"
        && !sig.pending && !sig.run && !f.still && !f.wearing && !f.showing ? t : -100;
      host.miss=-100;
    }
    if(a!=="idle"||sig.pending||f.still||f.playing)this.fileAt=-100;
    // A genuine paint job may leave the chosen brush easter egg for a later pet.
    if(work&&sig.toolKind==="paint"&&sig.run)host.painted=true;
    if(f.showing&&!old?.showing){
      // Pointing back while the paw withdraws turns it around where it is.
      this.settingsAt=t-this.settingsLeft(t);
      this.settingsOut=-100;
    }
    if(!f.showing&&old?.showing){this.settingsOut=t;this.settingsLength=t-this.settingsAt;}
    if(sig.pending&&!prev.pending)this.pendingAt=t;
    const newRun=!!(sig.run&&sig.run!==prev.run&&!prev.pending);
    // A new ID on an already occupied desk must not pull a second laptop.
    const nextJob=before && (newRun||sig.pending&&!prev.pending);
    const opening=!!sig.pending && !sig.retry && (!sig.run||sig.phase==="pending");
    if(fresh||!work&&!opening)this.fetched=false;
    // Creating a conversation may change the scope on submit. A pending job
    // found in a different thread or on landing is not a new submission.
    const localStart=sig.submitting && old?.signal?.ready && !old.signal.submitting &&
      !isWork(old.activity) && !old.signal.waiting && !landed && !old.still;
    if(opening && !prev.pending)this.fetched=!sig.runningCount && (fresh?!!localStart:!before);
    if(work&&!fresh&&(!before||nextJob)){
      this.resume=this.closing?.kind==="delivery"?t-this.closing.at:0;
      this.started=t;
      // A job fetches its laptop once. The same Run sits down again without the opening.
      this.switched=resync||nextJob||(!sig.run&&!sig.pending)||!!sig.retry||sig.run!==""&&sig.run===this.deskRun;
      // The next job continues on the same keys.
      if(!nextJob)this.deskAt=t;
      this.accepted=false;
      this.answering=prev.waiting&&sig.run&&sig.run===prev.run?t:-100;
      this.joining=false;
      this.closing=null;
    }
    // Also when the acceptance itself arrived with a catch-up: the paw drawn at
    // the portal belongs to this very submission.
    if(!fresh&&old.signal?.pending&&!sig.pending&&work&&sig.run&&!this.resume){
      this.started=t;this.switched=!!sig.retry||!this.fetched;this.accepted=this.fetched;
      if(this.fetched)this.deskAt=t;
      this.fetched=false;
      this.joining=false;
    }
    if(work&&sig.run)this.deskRun=sig.run;
    const elapsed=t-this.started, time=t-this.changed;
    const canceled=sig.stopping||sig.canceled;
    const observed=!!(prev.run||prev.pending||before||prev.waiting);
    const receipt=sig.delivered && (!sig.latest || sig.latest===sig.delivered) &&
      !sig.run && !sig.pending && !canceled && !sig.failed && !waiting;
    if(this.closing?.kind==="delivery" && !receipt)this.closing=null;
    if(!fresh && observed && ((canceled&&!prev.stopping&&!prev.canceled)||(sig.failed&&!prev.failed))){
      this.closing={kind:sig.failed?"B067":elapsed<1.4?"B069":"B068",at:t};
    }else if(!fresh && receipt && sig.delivered!==this.lastDelivery){
      this.lastDelivery=sig.delivered;
      this.closing={kind:"delivery",at:t};
    }
    if(waiting || sig.pending || sig.run&&!canceled && !sig.failed ||
        work&&!canceled&&!sig.failed&&this.closing?.kind!=="delivery" ||
        f.wearing||f.showing||stage<.2||host.dragging)this.closing=null;
    const pending=!!(sig.pending||sig.run||sig.stopping||sig.waiting||sig.runningCount);
    host.free=!!(a==="idle"&&!pending&&!this.closing&&!f.wearing&&!f.showing&&!f.still&&!f.playing&&!host.stage&&!host.dragging);
    if(!host.free)host.gesture=null;
    if(f.wearing||f.headset&&a==="idle"&&!pending&&!this.closing)return handoff("idle",0,{native:true});
    // The settings button stays responsive itself. The cat only handles the
    // switches at rest. A fading idle card must not own the start of a real job.
    if(a==="idle"&&!pending&&!this.closing&&(f.showing||f.card)){
      const age=t-this.settingsAt;
      const entry=age<.48 ? age*(.66+.34*age/.48) : age;
      return handoff("B082",f.showing?Math.min(2.62,entry):this.settingsLeft(t));
    }
    if(this.closing){
      const {kind,at}=this.closing,u=t-at;
      if(kind==="delivery"){
        if(u<1.71)return handoff("N13",u);
        if(u<3.13)return handoff("B057",u-1.36);
        if(!work&&u<3.74)return handoff("B058",u-3.13,{foldOnly:true});
        if(!work&&u<5.32)return handoff("B059",u-3.74);
      }else if(u<clips[kind].duration)return handoff(kind,u);
      this.closing=null;
    }
    if(sig.stopping&&!work)return handoff("idle",0);
    if(waiting)return handoff("N11",Math.min(time,3.5));
    if(work&&this.resume&&elapsed<2.16)return handoff(this.resume<2.6?"A055":"A056",elapsed);
    if(!this.resume&&opening&&this.fetched)return handoff("B052",Math.min(.54,t-this.pendingAt));
    // A088 has no independent foreground notification in this host. A real
    // wait owns N11 above, never infer a notification from the task total.
    if(host.dragging&&!work)return handoff("idle",0);
    if(draft>0 && t-this.fileAt<1.08 && !host.gesture && stage>1.1)
      return handoff("A071",t-this.fileAt);
    if(work){
      if(t-this.answering<2.64)return handoff("N12",t-this.answering);
      if(this.joining&&elapsed<1.38)return handoff("A046",elapsed+.72);
      if(!this.switched&&!this.resume&&this.answering<0){
        // The three Claude excerpts share a motor. At q=1.12 the fetch
        // becomes the lid. B044's motor starts .20s into that clip.
        // Direct starts keep A049's ear response. Switch before the
        // portal opens so a side door never turns into a floor door.
        const fetch=elapsed-(this.accepted?0:.33);
        if(fetch<0)return handoff("A049",elapsed);
        if(fetch<.83)return handoff("B053",fetch);
        const lid=fetch-.83;
        if(lid<1.6)return handoff("B054",lid);
        if(this.accepted&&lid<2.18)return handoff("B044",1.32+lid);
      }
      if(stage<1.57&&t-host.writing<2.74)return handoff("N10",.34+t-host.writing);
      // Counts and tool names describe the job. Neither chooses artwork.
      // Never replay the lift/opening portion of a single-job clip on a loop.
      if(a==="thinking"||a==="planning")return clock("A007",time,2.95);
      if(a==="searching")return clock("A047",time,3.12);
      if(a==="browsing"&&f.monitor&&pose.beat>=1.9&&pose.beat<3.78)
        return handoff("B056",pose.beat-1.9);
      if(pose.motionId==="face-8"||pose.motionId==="face-9")return clock("B056",t-this.motionAt,1.88);
      if(pose.motionId==="face-1")return clock("B020",t-this.motionAt,2.7);
      return clock("B055",t-this.deskAt,2);
    }
    if(!fresh&&stage<1.1){
      const progress=t-host.writing;
      return stage>.46?handoff("A073",stage):progress<.4?handoff("A071",progress):clock("A072",progress,2.2);
    }
    if(host.gesture) {
      const h=host.gesture, age=t-h.at;
      const duration=clips[h.key]?.duration??2.36;
      const u=h.releaseAt!=null&&age>=h.releaseAt?2.95+age-h.releaseAt:h.hold?Math.min(h.stop,age):age;
      if(Object.hasOwn(clips,h.key)&&u<duration)return handoff(h.key,u,{dx:h.dx,dy:h.dy,gesture:true});
      host.gesture=null;
    }
    // Use the quieter selected blink for a passive glance. Intentional
    // clicks still use the original side glance. Neither tracks the cursor.
    if(a==="idle"&&pose.motionId==="face-4"&&!(t<host.clickUntil))
      return handoff("B007",t-this.motionAt);
    const allowed=t<host.clickUntil?direct:ambient;
    const key=a==="idle" && allowed[pose.motionId];
    return key ? handoff(key,t-this.motionAt,{native:true}) : handoff("idle",0,{quiet:true});
  }
  /** How far into the settings gesture the withdrawing paw still is. */
  settingsLeft(t) {
    return Math.min(this.settingsLength,.94)*Math.max(0,1-(t-this.settingsOut)/.42);
  }
}
