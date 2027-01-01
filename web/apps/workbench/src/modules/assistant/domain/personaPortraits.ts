import { dokoEyes, litPortrait, portraitLight } from "./assistant-avatar/flowAppearance";
import type { PersonaCat } from "./personaCats";

/**
 * Still, front-on portraits of the coloured persona cats, drawn by hand in a 100 by 100 box.
 * They share a crop with doko's black icon: head axis x 50, chin y 96. All six cats also share one
 * face, doko's own eyes, so a portrait holds no eye or other facial feature; only the eye colour
 * differs, from `EYE_INK`. What else tells the cats apart is the outline of ears, cheeks and jaw,
 * and the coat's colours and sides. The live cat has
 * its own coat drawing in `assistant-avatar`. Colours here belong to the illustration, not to the
 * UI palette.
 */
interface Portrait {
  /** Outline from ear tips to chin, mirrored about x 50. */
  readonly head: string;
  readonly fur: string;
  /** Markings under the light-theme edge. Pale ones that reach the outline belong here. */
  readonly coat?: string;
  /** Markings that cover the light-theme edge, because they already stand out on a white page. */
  readonly patches?: string;
  /**
   * Contour kept inside the outline, so it never adds a halo or changes the head's size. The fur's
   * own colour when left out.
   */
  readonly edge?: string;
  /** Dark coat or ear patches that can catch reflected light. */
  readonly light?: { strength: number; patch?: string };
}

const MASK_EARS = "M0 47C16 42.5 30 33 34.4 18.6L20 0H0ZM100 47C84 42.5 70 33 65.6 18.6L80 0H100Z";
const CALICO_EAR = "M57.6 8C60.4 28 54 35.2 63.4 41.6C73 48 82 39 100 60V0H60Z";
const PORTRAITS: Readonly<Record<Exclude<PersonaCat, "01">, Portrait>> = {
  // Concise: dense round head, short round ears. One unbroken deep slate from ears to eyes, dark
  // enough for the honey eyes to read at 16px, and a pale blue underside that starts just below them
  // and climbs higher on the viewer's right.
  "02": {
    head: "M50 96C24.5 96 5 81 5 60C5 50 7.8 43.4 13 36.2L15 13.8C15.5 8.2 19.8 6.8 23.6 10.2L35 20C37.4 21.9 39.2 22 42.4 21.5Q50 20.5 57.6 21.5C60.8 22 62.6 21.9 65 20L76.4 10.2C80.2 6.8 84.5 8.2 85 13.8L87 36.2C92.2 43.4 95 50 95 60C95 81 75.5 96 50 96Z",
    fur: "#2E4366",
    coat: '<path d="M19 32.5L20 19.6C20.2 17.4 21.8 17 23.4 18.4L30.6 24.6C25.6 25.6 21.8 28.4 19 32.5ZM81 32.5L80 19.6C79.8 17.4 78.2 17 76.6 18.4L69.4 24.6C74.4 25.6 78.2 28.4 81 32.5Z" fill="#162440"/>'
      + '<path d="M0 71C16 77 34 78 50 76.5C66 75 84 74 100 66V100H0Z" fill="#A9C7F1"/>',
    light: { strength: .47 },
  },
  // Explanatory: large wide-set pointed ears and a tapered jaw. Cream coat, plum ears and mask.
  "03": {
    head: "M50 96C30 96 9.4 81 7 60C6.2 51 8 43.5 11.6 36L10.6 7.4C10.5 3.4 13.6 2 16.8 4.6L35.6 19.8C37.8 21.6 39.4 22 42.4 21.6Q50 20.8 57.6 21.6C60.6 22 62.2 21.6 64.4 19.8L83.2 4.6C86.4 2 89.5 3.4 89.4 7.4L88.4 36C92 43.5 93.8 51 93 60C90.6 81 70 96 50 96Z",
    fur: "#FFDEA1",
    coat: '<path d="M16.5 60C16.5 46.5 25 37.5 34.5 37.5C42 37.5 44.5 42.5 50 42.5C55.5 42.5 58 37.5 65.5 37.5C75 37.5 83.5 46.5 83.5 60C83.5 77 69 85 50 85C31 85 16.5 77 16.5 60Z" fill="#482534"/>',
    patches: '<path d="' + MASK_EARS + '" fill="#482534"/>',
    edge: "#D9A562",
    light: { strength: .74, patch: MASK_EARS },
  },
  // Candid: tall upright ears and a broad jaw. Orange tabby with rust stripes. The small golden
  // marking is fur on the lower face, below the eyes, so both eyes sit on orange.
  "04": {
    head: "M50 96C27 96 6 82.6 6 61C6 50.6 8.4 43 12.6 35L13.4 6.6C13.5 2.8 16.4 2 19 4.6L34.4 19.6C36.6 21.7 38.4 22 41.6 21.4Q50 20 58.4 21.4C61.6 22 63.4 21.7 65.6 19.6L81 4.6C83.6 2 86.5 2.8 86.6 6.6L87.4 35C91.6 43 94 50.6 94 61C94 82.6 73 96 50 96Z",
    fur: "#E76B2F",
    coat: '<path d="M0 72Q12 79 22 77.5C33 76 38 71 50 71C62 71 67 76 78 77.5Q88 79 100 72V100H0Z" fill="#FFB544"/>',
    patches: '<path d="M0 43.5C21 36 24 28 31.6 19.6L18 0H0ZM100 43.5C79 36 76 28 68.4 19.6L82 0H100ZM0 45Q20.4 43.6 21.6 49.4Q22.8 54.8 0 55.4ZM100 45Q79.6 43.6 78.4 49.4Q77.2 54.8 100 55.4ZM34.6 10C35.8 28.5 40.2 38.1 44 36Q47.4 33.8 43.4 10ZM65.4 10C64.2 28.5 59.8 38.1 56 36Q52.6 33.8 56.6 10Z" fill="#B44A2B"/>'
      + '<path d="M16.2 31.6Q16 24 17.2 16.4Q21.8 18.4 24.6 22.4Q20.2 25.6 16.2 31.6ZM83.8 31.6Q84 24 82.8 16.4Q78.2 18.4 75.4 22.4Q79.8 25.6 83.8 31.6Z" fill="#FFE7AB"/>',
  },
  // Warm: soft rounded ears and slightly puffed low cheeks. Grey and white. The grey runs further
  // down the viewer's right cheek, outside the eye, so both eyes sit on white.
  "07": {
    head: "M50 96C23.6 96 4.6 83 4.6 64C4.6 52.4 8.6 43.6 14 35.4L15.6 10.6C16 6 19.6 4.9 22.8 7.9L35.2 19.6C37.4 21.6 39 21.9 42 21.4Q50 20 58 21.4C61 21.9 62.6 21.6 64.8 19.6L77.2 7.9C80.4 4.9 84 6 84.4 10.6L86 35.4C91.4 43.6 95.4 52.4 95.4 64C95.4 83 76.4 96 50 96Z",
    fur: "#99ABCE",
    coat: '<path d="M0 57C15.4 54 14.4 41.4 32.4 43C41.4 44 45.4 27.6 50 28C54.6 28.4 53 44 61 44C71 44 80 49 80.5 60C81.5 71 88 78 100 77V100H0Z" fill="#FFFFFA"/>'
      + '<path d="M16.4 35.4Q16.4 24.7 18.2 22Q19.8 19.8 28 26.8Q21.4 29.4 16.4 35.4ZM83.6 35.4Q83.6 24.7 81.8 22Q80.2 19.8 72 26.8Q78.6 29.4 83.6 35.4Z" fill="#FFD2CE"/>'
      + '<path d="M36 10Q36.4 31 40.4 31Q43.4 31 43 10ZM57 10Q57 35 60.6 35Q64.4 35 64 10Z" fill="#748DB0"/>',
    edge: "#8C9FC2",
  },
  // Playful: perky outward ears and round cheeks over a small chin. Calico, orange on the viewer's
  // left and navy on the right.
  "08": {
    head: "M50 96C26.6 96 6.4 80.4 5.4 60.6C5 50 7.6 43 12.4 35L13 9C13.1 4.9 16.4 4.2 19.2 6.7L34.2 20C36.6 22 38.6 22.3 41.8 21.7Q50 20.6 58.2 21.7C61.4 22.3 63.4 22 65.8 20L80.8 6.7C83.6 4.2 86.9 4.9 87 9L87.6 35C92.4 43 95 50 94.6 60.6C93.6 80.4 73.4 96 50 96Z",
    fur: "#FFFDF5",
    patches: '<path d="M0 67C9 51 16 58 23.4 65.4C31 76 46 76 45.4 56.4C44.8 41.6 51 31.4 51.8 8L40 0H0Z" fill="#FF8528"/>'
      + '<path d="' + CALICO_EAR + '" fill="#1B2036"/>'
      + '<path d="M17.4 34.4Q17.2 26 19 20.6Q20.4 17.4 27.8 26.6Q22.4 28.6 17.4 34.4Z" fill="#FFE39F"/>'
      + '<path d="M82.6 34.4Q82.8 26 81 20.6Q79.6 17.4 72.2 26.6Q77.6 28.6 82.6 34.4Z" fill="#FF6367"/>',
    edge: "#C2B08E",
    light: { strength: .91, patch: CALICO_EAR },
  },
};

/** The SVG source of a coloured cat's portrait. The black cat keeps doko's own brand icon. */
export function personaPortrait(cat: Exclude<PersonaCat, "01">, dark: boolean): string {
  const { head, fur, coat = "", patches = "", edge = fur, light } = PORTRAITS[cat];
  // Half of each stroke falls outside the clip, so the visible edge is half this width.
  const line = (colour: string, width: number) =>
    `<path d="${head}" fill="none" stroke="${colour}" stroke-width="${width}"/>`;
  let drawn = coat + patches;
  if (!dark) drawn = coat + line(edge, 4) + patches;
  else if (light) {
    const glow = portraitLight(head, light.strength);
    // The slate cat's pale underside covers the light. A dark ear on a
    // light head catches it only within its original marking.
    drawn = light.patch
      ? drawn + `<clipPath id="p"><path d="${light.patch}"/></clipPath><g clip-path="url(#p)">${glow}</g>`
      : glow + drawn;
  }
  const face = dark && light
    ? litPortrait(head, fur, drawn)
    : `<clipPath id="h"><path d="${head}"/></clipPath>`
      + `<path d="${head}" fill="${fur}"/><g clip-path="url(#h)">${drawn}</g>`;
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
    + `${face}${dokoEyes(cat)}</svg>`;
}
