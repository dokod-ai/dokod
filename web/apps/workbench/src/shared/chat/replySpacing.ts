type Item = { id: string };
type TimelineRow = { kind: string; index?: number };
type AttachmentGroups = ReadonlyMap<number, readonly Item[]>;

// A message and the reports anchored before or after it share a virtual row.
// Only compact the gap after an immediately adjacent report of the same task.
export function continuedReplyIds(
  rows: readonly TimelineRow[],
  messages: readonly Item[],
  layout: { before: AttachmentGroups; nonInReplyAt: AttachmentGroups; at: AttachmentGroups },
  groups: ReadonlyMap<string, string>,
  separators: ReadonlyMap<number, number> | null,
) {
  return precedingItemIds(rows, messages, layout, separators, (previous, current) => {
    const group = groups.get(current);
    return Boolean(group && groups.get(previous) === group);
  });
}

export function precedingItemIds(
  rows: readonly TimelineRow[],
  messages: readonly Item[],
  layout: { before: AttachmentGroups; nonInReplyAt: AttachmentGroups; at: AttachmentGroups },
  separators: ReadonlyMap<number, number> | null,
  matches: (previous: string, current: string) => boolean,
  start = 0,
  end = rows.length,
) {
  const matched = new Set<string>();
  let previous: string | undefined;
  function visit({ id }: Item) {
    if (previous && matches(previous, id)) matched.add(previous);
    previous = id;
  }
  for (let position = start; position < end; position++) {
    const row = rows[position]!;
    if (row.kind !== "message" || row.index === undefined) {
      previous = undefined;
      continue;
    }
    if (separators?.has(position)) previous = undefined;
    layout.before.get(row.index)?.forEach(visit);
    visit(messages[row.index]!);
    layout.nonInReplyAt.get(row.index)?.forEach(visit);
  }
  if (end === rows.length) layout.at.get(messages.length)?.forEach(visit);
  return matched;
}
