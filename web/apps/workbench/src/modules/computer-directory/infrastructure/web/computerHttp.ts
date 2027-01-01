import type { DokodClient } from "@dokod/sdk";
import { t } from "../../../../i18n";
import type { ComputerDirectoryPort } from "../../ports/computerDirectoryPort";

const display = <T extends { name: string }>(computer: T): T => ({
  ...computer,
  name: computer.name || t("common.computer.defaultName"),
});

export function createWebComputerDirectoryPort(computer: DokodClient["computer"]): ComputerDirectoryPort {
  return {
    list: async (offset, signal) => {
      const page = await computer.list(offset, signal);
      return { ...page, computers: page.computers.map(display), removed: page.removed.map(display) };
    },
    get: (id, signal) => computer.get(id, signal).then(display),
    create: (name, signal, size, workRegion) => computer.create(name, signal, size, workRegion).then(display),
    rename: (id, name, signal) => computer.rename(id, name, signal).then(display),
    keep: (ids, signal) => computer.keep(ids, signal),
    remove: async (id, signal, options) => {
      await computer.remove(id, signal, options);
    },
  };
}
