export function runsBetweenBlanks<T extends { index: number }>(
  points: T[],
  connectBlanks: boolean
): T[][] {
  const runs: T[][] = [];
  for (const point of points) {
    const run = runs.at(-1);
    if (run && (connectBlanks || run.at(-1)?.index === point.index - 1)) {
      run.push(point);
    } else {
      runs.push([point]);
    }
  }
  return runs;
}
