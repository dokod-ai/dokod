import { lightCoat } from "./coatLight.js";
import { createRig } from "./flowRig.js";

// The moment of B017 with both paws up.
const MOMENT=.72;

/** Draws the excited head of a persona's cat once, with no clock running. Sized for a square canvas. */
export function drawExcitedDoko(canvas,cat,dark){
  const {Flow,Alt,setFrame}=createRig();
  const g=canvas.getContext("2d",{willReadFrequently:true});
  const scale=canvas.width/200*1.91;
  setFrame(false,dark,undefined,cat);
  g.setTransform(1,0,0,1,0,0);
  g.clearRect(0,0,canvas.width,canvas.height);
  g.setTransform(scale,0,0,scale,canvas.width/2,canvas.height/2+2*scale);
  Flow.begin(g,MOMENT*1e3,"head",false);
  g.save();
  Flow.scene("B017");
  Flow.deskSpace(g,0);
  Alt.draw(g,"excited",MOMENT,{dark,full:false});
  g.restore();
  Flow.finish();
  if(dark)lightCoat(g,cat);
}
