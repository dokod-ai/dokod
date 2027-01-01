import { dokoIcon } from "./assistant-avatar/flowAppearance";
import { personaPortrait } from "./personaPortraits";

/** The cats drawn for the official personas. "01" is doko's own black coat. */
export type PersonaCat = "01" | "02" | "03" | "04" | "07" | "08";

const PERSONA_CATS: ReadonlyMap<string, PersonaCat> = new Map([
  ["preset:balanced", "01"],
  ["preset:concise", "02"],
  ["preset:explanatory", "03"],
  ["preset:candid", "04"],
  ["preset:warm", "07"],
  ["preset:playful", "08"],
]);

/** Custom personas, and any persona this version does not know, use the black cat. */
export function personaCat(personaId: string): PersonaCat {
  return PERSONA_CATS.get(personaId) ?? "01";
}

/** A still, front-on portrait. The black cat's portrait is doko's brand icon itself. */
export function personaCatIcon(cat: PersonaCat, dark = false): string {
  if (cat === "01") return dokoIcon(dark);
  return "data:image/svg+xml," + encodeURIComponent(personaPortrait(cat, dark));
}
