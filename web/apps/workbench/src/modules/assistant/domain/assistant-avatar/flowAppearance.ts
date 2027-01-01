import { proxy } from "valtio/vanilla";
import type { PersonaCat } from "../personaCats";

// Keep the same pixel grid throughout a handoff between poses.
export const HERO_MAX_DPR = 1.5;

export type DokoForm = "head" | "full" | "classic";
// Every load starts at home as a head. Nothing here is stored, and no setting changes the form:
// the whole body is seen only while playing.
export const dokoAppearance = proxy<{
  form: DokoForm;
  together: boolean;
  canPlay: boolean;
}>({ form: "head", together: false, canPlay: false });

// Profile icons are a front elevation with breathing room for optical cropping.
// This path stays the same in both display modes, including during a gesture.
export const DOKO_SILHOUETTE='M50 96C25.8 96 6 79.9 6 58.5C6 48.4 8.5 42.8 13.4 34.3L15.4 7.6C15.7 3.9 18.5 3 21.1 5.7L35.1 19.4C37.3 21.5 38.8 21.9 42 21.4Q50 20.2 58 21.4C61.2 21.9 62.7 21.5 64.9 19.4L78.9 5.7C81.5 3 84.3 3.9 84.6 7.6L86.6 34.3C91.5 42.8 94 48.4 94 58.5C94 79.9 74.2 96 50 96Z'
// The one source of eye colour, for the portraits here and the live rig. Each ink is picked to stand
// out on the fur its eyes sit on. Eye shape, position and movement are the same for every cat.
export const EYE_INK: Readonly<Record<PersonaCat, string>> = Object.freeze({
  "01": "#2E8EFF", // doko blue on black
  "02": "#FFD98A", // light honey on deep slate
  "03": "#BFE6FF", // light ice on the plum mask
  "04": "#2E0F2A", // dark aubergine on orange
  "07": "#07604E", // deep jade on white
  "08": "#14204F", // midnight on orange and ivory
});
// The eyes are the live cat's own open eyes (`alert` in the rig), looking straight ahead: solid
// upright capsules mirrored about x=50, slightly wider than the rig's for 16px. Every persona cat's
// portrait uses this same markup in its own ink.
export const dokoEyes=(cat: PersonaCat)=>'<g fill="'+EYE_INK[cat]+'"><rect x="27.5" y="50" width="12" height="20" rx="6"/><rect x="60.5" y="50" width="12" height="20" rx="6"/></g>'

/** The light on black fur, also what is drawn beside it. */
const FUR_LIGHT = "#A0AABB";

// SVG counterpart of the canvas light for tiny shell icons. Paint three
// nested bands *inside* the silhouette, strongest towards the top left.
// The shell never needs the animation runtime or a canvas readback.
export function portraitLight(head: string, strength: number) {
  return '<linearGradient id="sky" x2="40%" y2="100%">'
    + `<stop stop-color="${FUR_LIGHT}"/>` + '<stop offset="1" stop-color="#626A79"/></linearGradient>'
    + `<g opacity="${strength}" stroke="url(#sky)" fill="none" stroke-linejoin="round">`
    + `<path d="${head}" stroke-width="3.6" opacity=".16"/>`
    + `<path d="${head}" stroke-width="2.2" opacity=".38"/>`
    + `<path d="${head}" stroke-width="1" opacity=".66"/></g>`;
}

/** Mask the complete portrait once, including its lit edges. */
export function litPortrait(head: string, fur: string, detail: string) {
  return `<mask id="h" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><path d="${head}" fill="white"/></mask>`
    + `<g mask="url(#h)"><path d="M0 0L100 0L100 100L0 100Z" fill="${fur}"/>${detail}</g>`;
}

// Black fur on a dark page needs an edge of its own to be seen at 20px. The mask keeps its inner half.
const DARK_PAGE_OUTLINE = `<path d="${DOKO_SILHOUETTE}" fill="none" stroke="${FUR_LIGHT}" stroke-width="8" stroke-linejoin="round"/>`;

function dokoHead(dark: boolean) {
 const head = DOKO_SILHOUETTE;
 return dark
   ? litPortrait(head, "#0B0B0E", portraitLight(head, 1) + DARK_PAGE_OUTLINE)
   : `<path d="${head}" fill="#0B0B0E" stroke="none" stroke-width="4.6" stroke-linejoin="round"/>`;
}

export function dokoIcon(dark=false){
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'+dokoHead(dark)+dokoEyes("01")+'</svg>'
 return 'data:image/svg+xml,'+encodeURIComponent(svg)
}

/** doko asleep, for a place that waits for the user: a still picture, its head tilted and its eyes closed. */
export function sleepingDokoIcon(dark = false): string {
  const line = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';
  return "data:image/svg+xml," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 132 116">'
    + `<g transform="translate(2 14) rotate(-7 50 96)">${dokoHead(dark)}`
    + `<path d="M26 60Q33.5 67.5 41 60M59 60Q66.5 67.5 74 60" ${line} stroke="${EYE_INK["01"]}" stroke-width="5"/></g>`
    + `<path d="M98 36h11l-11 13h11M115 12h9l-9 11h9" ${line} stroke="${FUR_LIGHT}" stroke-width="3.6"/></svg>`,
  );
}
