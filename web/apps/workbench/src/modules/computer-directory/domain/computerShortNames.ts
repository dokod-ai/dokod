import { computerTitle, isLocalComputer, isCloudComputer } from "./computer";

interface NamedComputer {
  readonly computerId: string;
  readonly kind: string;
  readonly name?: string;
}

/** Columns a short name may take; a CJK character takes two. */
const MAX_COLUMNS = 12;

/** A Mac nobody has renamed reports its Bonjour host name, such as "someones-MacBook-Pro.local". */
const MAC_HOST_NAME = /(?:MacBook(?:-(?:Pro|Air))?|iMac(?:-Pro)?|Mac-(?:mini|Studio|Pro))(?:-\d+)?\.local$/i;

function columns(character: string): number {
  return (character.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1;
}

function take(characters: readonly string[], limit: number): string {
  let used = 0;
  let taken = "";
  for (const character of characters) {
    used += columns(character);
    if (used > limit) break;
    taken += character;
  }
  return taken.trimEnd();
}

/** Cuts the middle out of a long name: what tells names apart is mostly at the end. */
function cut(name: string): string {
  const characters = [...name];
  const width = characters.reduce((sum, character) => sum + columns(character), 0);
  if (width <= MAX_COLUMNS) return name;
  const tail = [...take(characters.toReversed(), 6)].toReversed().join("").trimStart();
  return `${take(characters, MAX_COLUMNS - 7)}…${tail}`;
}

/** The words of a name; a dash or colon between spaces only separates them. */
function words(name: string): string[] {
  return name.split(/\s+(?:[-–—:：|/]\s+)?/).filter(Boolean);
}

/** "Studio - east" is "east" next to "Studio - west"; "Computer 1" stays, as "1" alone names nothing. */
function withoutSharedStart(name: string, others: readonly string[]): string {
  const own = words(name);
  let shared = 0;
  for (const other of others) {
    const theirs = words(other);
    let same = 0;
    while (same < own.length && own[same] === theirs[same]) same += 1;
    shared = Math.max(shared, same);
  }
  for (; shared > 0; shared -= 1) {
    const rest = own.slice(shared).join(" ");
    if (/\p{L}/u.test(rest)) return rest;
  }
  return name;
}

/**
 * A short name for every computer, by computer ID, for places too narrow for the full one. It comes from the
 * current names, so a rename shows at once. Names that would read the same fall back to a longer form.
 */
export function computerShortNames(computers: readonly NamedComputer[]): ReadonlyMap<string, string> {
  const cloud = computers.filter((computer) => isCloudComputer(computer.kind));
  const macs = computers.filter((computer) => isLocalComputer(computer.kind));
  const full = new Map(
    computers.map((computer) => {
      const title = isLocalComputer(computer.kind) ? computer.name?.trim() || "Mac" : computerTitle(computer, cloud);
      return [computer.computerId, title.replace(/(.)\.local$/i, "$1")];
    }),
  );
  const brief = ({ computerId, kind, name }: NamedComputer): string => {
    if (macs.length === 1 && isLocalComputer(kind) && MAC_HOST_NAME.test(name?.trim() ?? "")) return "Mac";
    const others = [...full].flatMap(([id, title]) => (id === computerId ? [] : title));
    return withoutSharedStart(full.get(computerId)!, others);
  };
  const forms = computers.map((computer) => {
    const title = full.get(computer.computerId)!;
    const short = brief(computer);
    return { id: computer.computerId, forms: [cut(short), cut(title), title] };
  });
  const picked = new Map(forms.map(({ id }) => [id, 0]));
  const shown = () => new Map(forms.map(({ id, forms: own }) => [id, own[picked.get(id)!]!]));
  for (;;) {
    const names = shown();
    const clashing = forms.filter(
      ({ id, forms: own }) =>
        picked.get(id)! < own.length - 1 &&
        [...names].some(([other, name]) => other !== id && name === names.get(id)),
    );
    if (clashing.length === 0) return names;
    for (const { id } of clashing) picked.set(id, picked.get(id)! + 1);
  }
}
