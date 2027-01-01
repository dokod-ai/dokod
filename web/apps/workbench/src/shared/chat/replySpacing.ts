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
  const compact = new Set<string>();
  let previous: string | undefined;
  function visit({ id }: Item) {
    const group = groups.get(id);
    if (group && previous && groups.get(previous) === group) compact.add(previous);
    previous = group ? id : undefined;
  }
  rows.forEach((row, position) => {
    if (row.kind !== "message" || row.index === undefined) {
      previous = undefined;
      return;
    }
    if (separators?.has(position)) previous = undefined;
    layout.before.get(row.index)?.forEach(visit);
    visit(messages[row.index]!);
    layout.nonInReplyAt.get(row.index)?.forEach(visit);
  });
  layout.at.get(messages.length)?.forEach(visit);
  return compact;
}
