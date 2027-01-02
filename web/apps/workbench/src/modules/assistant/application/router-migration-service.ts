import type { DokodClient } from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { retryDynamicImport } from "../../../shared/preloadableLazy";
import type { AgentWorkbenchService } from "../../agent/contract";
import type { AssistantRouterProfileService } from "./router-profile-service";
import type {
  IAssistantService,
  RouterMigrationAction,
  RouterMigrationCandidate,
  RouterMigrationResult,
  RouterMigrationService as Contract,
  RouterOwnershipCheck,
} from "../contract";
import { computerTitle, computerUnavailable } from "../../computer-directory/contract";
import type { RouterMigrationTarget } from "./routerMigrationTarget";

export type RouterProfileMigrationPort = Pick<
  AssistantRouterProfileService,
  "store" | "save" | "refresh"
>;

/**
 * Workbench-scoped Router guard for environment pages (Workspaces & Cloud Computers).
 * Reads the account's RouterProfile directly without scanning conversations,
 * constructing AssistantScope eagerly, or waking sandboxes, and never mutates
 * the Home settings draft.
 */
export class RouterMigrationServiceImpl implements Contract {
  declare readonly _serviceBrand: undefined;

  constructor(
    private readonly dokod: Pick<DokodClient, "assistant" | "agentManage">,
    private readonly workbench: AgentWorkbenchService,
    private readonly routerProfile: RouterProfileMigrationPort,
    private readonly currentAssistant: () => IAssistantService | null,
  ) {}

  async inspectComputerOwnership(
    computerId: string,
    signal?: AbortSignal,
  ): Promise<RouterOwnershipCheck> {
    return this.inspectOwnership({ computerId }, signal);
  }

  async inspectAgentOwnership(
    computerId: string,
    agentKey: string,
    signal?: AbortSignal,
  ): Promise<RouterOwnershipCheck> {
    return this.inspectOwnership({ computerId, agentKey }, signal);
  }

  candidatesForComputerDeletion(
    deletingComputerId: string,
  ): readonly RouterMigrationCandidate[] {
    const out: RouterMigrationCandidate[] = [];
    const computers = this.workbench.computers.store.directory.computers;
    for (const computer of computers) {
      if (computer.computerId === deletingComputerId) continue;
      const computerLabel = computerTitle(computer, computers);
      for (const agent of this.workbench.management.selectable(computer.computerId)) {
        out.push({
          computerId: computer.computerId,
          agentKey: agent.ref.agentKey,
          computerLabel,
          agentLabel: agent.label || agent.ref.agentKey,
          unavailable: computerUnavailable(computer),
        });
      }
    }
    return out;
  }

  candidatesForAgentUninstall(
    computerId: string,
    agentKey: string,
    currentComputerLabel?: string,
  ): readonly RouterMigrationCandidate[] {
    const directory = this.workbench.computers.store.directory.computers;
    const computers = [...directory].sort(
      (a, b) => (a.computerId === computerId ? -1 : b.computerId === computerId ? 1 : 0),
    );
    const out: RouterMigrationCandidate[] = [];
    for (const computer of computers) {
      const computerLabel =
        computer.computerId === computerId && currentComputerLabel
          ? currentComputerLabel
          : computerTitle(computer, directory);
      for (const agent of this.workbench.management.selectable(computer.computerId)) {
        if (computer.computerId === computerId && agent.ref.agentKey === agentKey) continue;
        out.push({
          computerId: computer.computerId,
          agentKey: agent.ref.agentKey,
          computerLabel,
          agentLabel: agent.label || agent.ref.agentKey,
          unavailable: computerUnavailable(computer),
        });
      }
    }
    return out;
  }

  async deleteComputerWithDisposition(input: {
    computerId: string;
    ownership: RouterOwnershipCheck;
    action: RouterMigrationAction;
    target?: { computerId: string; agentKey: string };
  }): Promise<{ readonly ok: boolean; readonly error?: string }> {
    if (input.ownership.status === "loading" || input.ownership.status === "error") {
      return {
        ok: false,
        error:
          input.ownership.status === "error"
            ? input.ownership.error
            : t("assistant.routerMigration.checkingOwnership"),
      };
    }
    let clearRouterProfile = false;
    if (input.ownership.status === "affects_router") {
      if (input.action === "migrate") {
        if (!input.target) {
          return {
            ok: false,
            error: t("assistant.errors.selectTargetPrompt"),
          };
        }
        const migrated = await this.migrateRouterTarget({
          computerId: input.target.computerId,
          agentKey: input.target.agentKey,
          deletingComputerId: input.computerId,
        });
        if (!migrated.ok) {
          return { ok: false, error: migrated.error };
        }
      } else {
        clearRouterProfile = true;
      }
    }
    const removed = await this.workbench.computers.remove(
      input.computerId,
      clearRouterProfile ? { clearRouterProfile: true } : undefined,
    );
    if (!removed) {
      return {
        ok: false,
        error:
          this.workbench.computers.store.activity.deleteError ||
          t("assistant.errors.dokodUnavailable"),
      };
    }
    this.notifyRouterEnvironmentChanged();
    return { ok: true };
  }

  /** Only the delete and uninstall dialogs switch the Router over, so the steps load when one of them asks. */
  async migrateRouterTarget(input: RouterMigrationTarget): Promise<RouterMigrationResult> {
    const steps = await retryDynamicImport(() => import("./routerMigrationTarget")).catch(() => null);
    if (!steps) return { ok: false, error: t("assistant.errors.dokodUnavailable") };
    return steps.migrateRouterTarget(this.dokod, this.routerProfile, this.currentAssistant, input);
  }

  notifyRouterEnvironmentChanged(): void {
    const assistant = this.currentAssistant();
    if (assistant) {
      void assistant.refresh();
    }
    void this.routerProfile.refresh({ silent: true });
  }

  private async inspectOwnership(
    target: { computerId: string; agentKey?: string },
    signal?: AbortSignal,
  ): Promise<RouterOwnershipCheck> {
    const effectiveSignal = signal ?? new AbortController().signal;
    try {
      const { profile } = await this.dokod.assistant.routerProfile.get(effectiveSignal);
      if (effectiveSignal.aborted) return { status: "loading" };
      if (!profile || profile.computerId !== target.computerId) {
        return { status: "unaffected" };
      }
      if (target.agentKey && profile.agentKey !== target.agentKey) {
        return { status: "unaffected" };
      }
      return { status: "affects_router" };
    } catch (error) {
      if (effectiveSignal.aborted) return { status: "loading" };
      return { status: "error", error: errorMessage(error) };
    }
  }
}
