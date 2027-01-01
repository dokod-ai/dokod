/** Prepends an older history page; rows already held are newer and win. */
export function prependOlder<T>(rows: T[], older: T[], key: (value: T) => string): T[] {
  const held = new Set(rows.map(key));
  return [...older.filter((item) => !held.has(key(item))), ...rows];
}
