import type { Computer, WorkspaceDisk } from "@dokod/sdk";

// The largest disk of this size, whatever the plan allows: 60 GiB on 2 vCPU /
// 4 GiB, otherwise 100 GiB.
function diskCeilingMib({ cpuCount, memoryMib }: Computer): number {
  const small = cpuCount > 0 && cpuCount <= 2 && memoryMib > 0 && memoryMib <= 4 * 1024;
  return (small ? 60 : 100) * 1024;
}

// Computer records expose capability even at the limit. Match the workspace
// product limits until opening the dialog supplies the actual terms.
// A computer suspended past the plan cannot start, so its disk does not grow.
export function canExpandDisk(computer?: Computer): boolean {
  return !!computer && computer.kind === "cloud" && !!computer.diskResizable &&
    computer.scheduledDeletion?.reason !== "plan_limit" &&
    computer.diskMib > 0 && computer.diskMib + 10 * 1024 <= diskCeilingMib(computer);
}

export function diskChoices(terms: WorkspaceDisk | null): number[] {
  if (!terms?.resizable || terms.stepMib <= 0 || terms.nextDiskMib <= terms.diskMib) return [];
  const sizes: number[] = [];
  for (let size = terms.nextDiskMib; size <= terms.maxDiskMib; size += terms.stepMib) sizes.push(size);
  return sizes;
}

/** How much of the plan's disk total all the owner's Cloud Computers take, and what is left; null without a total. */
export function accountDisk(terms: WorkspaceDisk | null): { used: number; total: number; left: number } | null {
  if (!terms || terms.accountTotalMib <= 0) return null;
  const { accountUsedMib: used, accountTotalMib: total } = terms;
  return { used, total, left: Math.max(0, total - used) };
}

export function defaultDiskSize(sizes: number[], usedBytes?: number): number {
  if (usedBytes == null || !Number.isFinite(usedBytes)) return sizes[0] ?? 0;
  return sizes.find((size) => usedBytes <= size * 1024 ** 2 * 0.6) ?? sizes.at(-1) ?? 0;
}
