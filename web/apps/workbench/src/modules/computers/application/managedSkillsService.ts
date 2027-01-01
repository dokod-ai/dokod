import { IntentRead } from "../../../shared/intentRead";
import { DokodServerError, type AccountSkill, type AccountSkillDetail } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type {
  AccountSkillsPort,
  AccountSkillsState,
  SkillArchive,
} from "../domain/managedSkill";
import { errorMessage } from "../../../shared/errors";

function skillErrorMessage(error: unknown, scope: "import" | "item" | "list" | "market" = "item"): string {
  if (error instanceof DokodServerError) {
    switch (error.reason) {
      case "SKILL_ALREADY_EXISTS":
        if (scope === "market") return t("computers.skills.market.alreadyExists");
        return t("computers.skills.errors.SKILL_ALREADY_EXISTS");
      case "SKILL_DIRECTORY_INVALID":
        return t("computers.skills.errors.SKILL_DIRECTORY_INVALID");
      case "SKILL_SECRET_REJECTED":
        return t("computers.skills.errors.SKILL_SECRET_REJECTED");
      case "INVALID_ARGUMENT":
        if (scope === "import") return t("computers.skills.errors.INVALID_ARGUMENT");
        break;
      case "NOT_FOUND":
        if (scope === "item" || scope === "market") return t("computers.skills.errors.NOT_FOUND");
        break;
    }
  }
  return errorMessage(error);
}

const SKILL_DETAIL_CACHE_MAX_ENTRIES = 64;

export interface AccountSkillUpdates {
  onChanged(changed: () => void): () => void;
  onForeground(changed: (visible: boolean) => void): () => void;
}

type ListRead = "refresh" | "preserve-error";

export class AccountSkillsService {
  readonly store: AccountSkillsState = proxy({
    phase: "idle",
    skills: [],
    builtinSkills: [],
    imports: [],
    error: "",
    busy: false,
    toggling: [],
    deleting: [],
    detail: {
      skillId: "",
      phase: "idle",
      data: null,
      error: "",
    },
    market: {
      phase: "idle",
      skills: [],
      error: "",
      installing: [],
      installErrors: {},
    },
  });
  private readonly archives = new Map<string, SkillArchive>();
  private readonly detailCache = new Map<string, AccountSkillDetail>();
  private readonly skillGenerations = new Map<string, number>();
  private readonly skillMutationChains = new Map<string, Promise<unknown>>();
  private readonly pendingDeletes = new Set<string>();
  private reading: Promise<void> | null = null;
  private marketReading: Promise<void> | null = null;
  private queuedRead: ListRead | undefined;
  private listReadGeneration = 0;
  private listWriteGeneration = 0;
  private listStale = false;
  private listVisible = false;
  private stopForeground: (() => void) | null = null;
  private detailAbort: AbortController | null = null;

  constructor(
    private readonly port: AccountSkillsPort,
    private readonly lifetime: AbortSignal,
    private readonly updates: AccountSkillUpdates,
  ) {
    if (lifetime.aborted) return;
    const stopChanges = updates.onChanged(() => {
      this.detailRead.clear();
      this.listStale = true;
      if (this.listVisible) void this.open();
    });
    lifetime.addEventListener("abort", () => {
      this.setListActive(false);
      stopChanges();
      this.closeDetail();
      this.clearCache();
    }, { once: true });
  }

  clearCache(): void {
    this.detailAbort?.abort();
    this.detailAbort = null;
    this.detailRead.clear();
    this.detailCache.clear();
    this.archives.clear();
  }

  setListActive(active: boolean): void {
    if (!active) {
      this.stopForeground?.();
      this.stopForeground = null;
      if (this.listVisible) this.listStale = true;
      this.listVisible = false;
    } else if (!this.lifetime.aborted && !this.stopForeground) {
      this.stopForeground = this.updates.onForeground((visible) => {
        if (visible === this.listVisible) return;
        this.listVisible = visible;
        if (visible) void this.open({ force: this.store.phase === "ready" });
        else this.listStale = true;
      });
    }
  }

  open(options?: { force?: boolean }): Promise<void> {
    if (!options?.force && !this.listStale) {
      if (this.reading) return this.reading;
      if (this.store.phase === "ready") return Promise.resolve();
    }
    return this.refreshList();
  }

  private refreshList(mode: ListRead = "refresh"): Promise<void> {
    if (this.lifetime.aborted) return Promise.resolve();
    if (this.reading) {
      if (this.queuedRead !== "preserve-error") this.queuedRead = mode;
      return this.reading;
    }
    if (this.store.phase === "idle") this.store.phase = "loading";
    this.reading = this.drainListReads(mode);
    return this.reading;
  }

  private async drainListReads(mode: ListRead): Promise<void> {
    try {
      let next: ListRead | undefined = mode;
      while (next && !this.lifetime.aborted) {
        this.queuedRead = undefined;
        this.listStale = false;
        await this.read(next === "preserve-error");
        next = this.queuedRead;
      }
    } finally {
      this.reading = null;
      this.queuedRead = undefined;
    }
  }

  async inspect(files: readonly File[]): Promise<void> {
    if (this.store.busy) return;
    this.store.busy = true;
    this.store.error = "";
    try {
      const archives = await this.port.inspect(files);
      this.archives.clear();
      for (const archive of archives) this.archives.set(archive.id, archive);
      this.store.imports = archives.map(({ id, name }) => ({
        id,
        name,
        selected: true,
        state: "ready",
        error: "",
      }));
    } catch (error) {
      this.store.error = skillErrorMessage(error, "import");
    } finally {
      this.store.busy = false;
    }
  }

  selectImport(id: string, selected: boolean): void {
    if (this.store.busy) return;
    const row = this.store.imports.find((item) => item.id === id);
    if (row) row.selected = selected;
  }

  clearImports(): void {
    if (this.store.busy) return;
    this.store.imports = [];
    this.archives.clear();
  }

  async importSelected(): Promise<void> {
    if (this.store.busy) return;
    this.store.busy = true;
    this.store.error = "";
    const signal = this.lifetime;
    try {
      for (const row of this.store.imports.filter(
        (item) => item.selected && item.state !== "succeeded",
      )) {
        try {
          row.state = "uploading";
          row.error = "";
          const archive = this.archives.get(row.id);
          if (!archive) throw new Error(t("computers.skills.errors.archiveExpired"));
          const created = await this.port.create(archive.archive, signal);
          if (signal.aborted) return;
          this.listWriteGeneration++;
          this.detailRead.clear();
          this.detailCache.delete(created.id);
          this.store.skills = [
            created,
            ...this.store.skills.filter(
              (item) => item.id !== created.id,
            ),
          ];
          row.state = "succeeded";
        } catch (error) {
          row.state = "failed";
          row.error = skillErrorMessage(error, "import");
        }
      }
      if (this.store.imports.every((item) => item.state === "succeeded")) {
        this.store.imports = [];
        this.archives.clear();
      }
      await this.refreshList();
    } catch (error) {
      if (!signal.aborted) this.store.error = skillErrorMessage(error, "list");
    } finally {
      this.store.busy = false;
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    if (this.lifetime.aborted || this.pendingDeletes.has(id)) return false;
    const existing = this.store.skills.find((item) => item.id === id);
    if (!existing) return false;
    if (existing.enabled === enabled) return true;

    const prev = { ...existing };
    const gen = this.bumpSkillGeneration(id);
    const isCurrent = () => !this.lifetime.aborted && this.skillGeneration(id) === gen;
    const listReadGeneration = this.listReadGeneration;
    this.store.error = "";
    this.updateSkill(id, (skill) => ({ ...skill, enabled }));

    const success = await this.enqueueSkillMutation(id, async () => {
      if (!isCurrent()) return false;
      try {
        const updated = await this.port.setEnabled(id, enabled, this.lifetime);
        if (!isCurrent()) return false;
        this.updateSkill(id, () => updated);
        this.listWriteGeneration++;
        return true;
      } catch (error) {
        if (!isCurrent()) return false;
        this.updateSkill(id, () => prev);
        const reason = skillErrorMessage(error);
        this.store.error = reason;
        toast.error(reason);
        void this.refreshList("preserve-error");
        return false;
      }
    });
    if (success && (this.reading || this.listReadGeneration !== listReadGeneration)) {
      void this.refreshList();
    }
    return success;
  }

  private updateSkill(id: string, update: (skill: AccountSkill) => AccountSkill): void {
    this.store.skills = this.store.skills.map((item) => item.id === id ? update(item) : item);
    this.detailRead.clear();
    const cached = this.detailCache.get(id);
    if (cached) this.detailCache.set(id, { ...cached, skill: update(cached.skill) });
    if (this.store.detail.skillId === id && this.store.detail.data) {
      const detail = this.store.detail.data;
      this.store.detail.data = { ...detail, skill: update(detail.skill) };
    }
  }

  remove(id: string): Promise<boolean> {
    if (this.lifetime.aborted || this.pendingDeletes.has(id)) {
      return Promise.resolve(false);
    }
    const prevIndex = this.store.skills.findIndex((item) => item.id === id);
    if (prevIndex < 0) return Promise.resolve(false);
    const prev = { ...this.store.skills[prevIndex]! };
    this.bumpSkillGeneration(id);
    this.pendingDeletes.add(id);
    this.detailRead.clear();
    this.detailCache.delete(id);
    this.store.error = "";
    this.store.skills = this.store.skills.filter((item) => item.id !== id);
    if (this.store.detail.skillId === id) this.closeDetail();

    return this.enqueueSkillMutation(id, async () => {
      try {
        if (this.lifetime.aborted) return false;
        await this.port.remove(id, this.lifetime);
        this.listWriteGeneration++;
        if (this.reading) void this.refreshList();
        return !this.lifetime.aborted;
      } catch (error) {
        if (this.lifetime.aborted) return false;
        if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
          return true;
        }
        if (!this.store.skills.some((item) => item.id === id)) {
          const next = [...this.store.skills];
          next.splice(Math.min(prevIndex, next.length), 0, prev);
          this.store.skills = next;
        }
        const reason = skillErrorMessage(error);
        this.store.error = reason;
        toast.error(reason);
        void this.refreshList("preserve-error");
        return false;
      } finally {
        this.pendingDeletes.delete(id);
      }
    });
  }

  /** Reads the market again on every visit; a list already on screen stays while it does. */
  openMarket(): Promise<void> {
    if (this.lifetime.aborted) return Promise.resolve();
    this.store.market.installErrors = {};
    this.marketReading ??= this.readMarket().finally(() => {
      this.marketReading = null;
    });
    return this.marketReading;
  }

  private async readMarket(): Promise<void> {
    const { market } = this.store;
    if (market.phase !== "ready") market.phase = "loading";
    try {
      const skills = await this.port.listMarket(this.lifetime);
      if (this.lifetime.aborted) return;
      market.skills = skills;
      market.error = "";
      market.phase = "ready";
    } catch (error) {
      if (this.lifetime.aborted) return;
      market.error = skillErrorMessage(error, "list");
      if (market.phase !== "ready") market.phase = "error";
    }
  }

  async installFromMarket(id: string): Promise<void> {
    const { market } = this.store;
    if (this.lifetime.aborted || market.installing.includes(id)) return;
    market.installing = [...market.installing, id];
    delete market.installErrors[id];
    try {
      const installed = await this.port.installFromMarket(id, this.lifetime);
      if (this.lifetime.aborted) return;
      this.listWriteGeneration++;
      this.store.skills = [
        installed,
        ...this.store.skills.filter((item) => item.id !== installed.id),
      ];
      if (this.reading || this.store.phase !== "ready") void this.refreshList();
    } catch (error) {
      if (this.lifetime.aborted) return;
      // The Server may have installed it even though the reply was lost.
      await this.refreshList("preserve-error");
      if (this.lifetime.aborted || this.store.skills.some((item) => item.marketSkillId === id)) return;
      market.installErrors[id] = skillErrorMessage(error, "market");
    } finally {
      market.installing = market.installing.filter((item) => item !== id);
    }
  }

  private skillGeneration(id: string): number {
    return this.skillGenerations.get(id) ?? 0;
  }

  private bumpSkillGeneration(id: string): number {
    const next = this.skillGeneration(id) + 1;
    this.skillGenerations.set(id, next);
    return next;
  }

  private enqueueSkillMutation<T>(id: string, run: () => Promise<T>): Promise<T> {
    const prev = this.skillMutationChains.get(id) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(run);
    const tail = next.finally(() => {
      if (this.skillMutationChains.get(id) === tail) {
        this.skillMutationChains.delete(id);
      }
    });
    this.skillMutationChains.set(id, tail);
    return tail;
  }

  private rememberDetail(skillId: string, data: AccountSkillDetail): void {
    this.detailCache.delete(skillId);
    this.detailCache.set(skillId, data);
    while (this.detailCache.size > SKILL_DETAIL_CACHE_MAX_ENTRIES) {
      const oldest = this.detailCache.keys().next().value;
      if (oldest === undefined) break;
      this.detailCache.delete(oldest);
    }
  }

  private readonly detailRead = new IntentRead<AccountSkillDetail>();

  preloadDetail(id: string): void {
    if (this.lifetime.aborted || this.detailCache.has(id)) return;
    this.detailRead.warm(id, signal => this.port.detail(id, signal));
  }

  openDetail(skillId: string): void {
    if (this.lifetime.aborted) return;
    this.detailAbort?.abort();
    const controller = new AbortController();
    this.detailAbort = controller;
    const signal = AbortSignal.any([controller.signal, this.lifetime]);
    const warm = this.detailRead.take(skillId, signal);
    const cached = warm?.value ?? this.detailCache.get(skillId) ?? null;
    if (cached) {
      this.rememberDetail(skillId, cached);
      this.store.detail = {
        skillId,
        phase: "ready",
        data: cached,
        error: "",
      };
    } else {
      this.store.detail = {
        skillId,
        phase: "loading",
        data: null,
        error: "",
      };
    }
    if (warm?.value) return;
    const read = () => this.port.detail(skillId, signal);
    void (warm ? warm.promise.catch(error => {
      if (signal.aborted) throw error;
      return read();
    }) : read())
      .then((data) => {
        if (signal.aborted) return;
        this.rememberDetail(skillId, data);
        if (this.store.detail.skillId !== skillId) return;
        this.store.detail = {
          skillId,
          phase: "ready",
          data,
          error: "",
        };
      })
      .catch((error: unknown) => {
        if (signal.aborted || this.store.detail.skillId !== skillId) return;
        if (cached) {
          if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
            this.detailCache.delete(skillId);
            this.store.detail = {
              skillId,
              phase: "error",
              data: null,
              error: skillErrorMessage(error),
            };
          }
          return;
        }
        this.store.detail = {
          skillId,
          phase: "error",
          data: null,
          error: skillErrorMessage(error),
        };
      });
  }

  closeDetail(): void {
    this.detailAbort?.abort();
    this.detailAbort = null;
    this.store.detail = {
      skillId: "",
      phase: "idle",
      data: null,
      error: "",
    };
  }

  private async read(preserveError: boolean): Promise<void> {
    const signal = this.lifetime;
    this.listReadGeneration++;
    const generation = this.listWriteGeneration;
    try {
      const { skills, builtinSkills } = await this.port.listAll(signal);
      if (signal.aborted || generation !== this.listWriteGeneration) return;
      const inFlightById = new Map<string, (typeof skills)[number]>();
      for (const id of this.skillMutationChains.keys()) {
        if (this.pendingDeletes.has(id)) continue;
        const current = this.store.skills.find((item) => item.id === id);
        if (current) inFlightById.set(id, { ...current });
      }
      this.store.skills = skills
        .filter((item) => !this.pendingDeletes.has(item.id))
        .map((item) => inFlightById.get(item.id) ?? item);
      const validIds = new Set(this.store.skills.map((item) => item.id));
      for (const cachedId of this.detailCache.keys()) {
        if (!validIds.has(cachedId)) this.detailCache.delete(cachedId);
      }
      if (this.store.detail.skillId && !validIds.has(this.store.detail.skillId)) {
        this.closeDetail();
      }
      this.store.builtinSkills = builtinSkills;
      this.store.phase = "ready";
      if (!preserveError) this.store.error = "";
    } catch (error) {
      if (!signal.aborted && !this.queuedRead) {
        if (!preserveError) this.store.error = skillErrorMessage(error, "list");
        this.store.phase = "error";
      }
    }
  }
}
