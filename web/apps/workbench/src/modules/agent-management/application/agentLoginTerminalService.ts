import { TerminalOpenError } from "@dokod/sdk";
import { localLoginTerminal, TargetMacLoginError } from "../ports/localLoginTerminal";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type { AgentLoginTerminalService } from "../contract";
import { errorMessage } from "../domain/models";
import type { AgentManagementPort } from "../ports/agentManagementPort";
import type {
  LoginTerminalConnection,
  LoginTerminalPort,
} from "../ports/loginTerminal";

export class LoginTerminalService implements AgentLoginTerminalService {
  readonly store = proxy<{
    state: "idle" | "connecting" | "connected" | "closed" | "error";
    error: string;
    /** The error only says to continue in the dokod app on the target Mac. */
    onTargetMac: boolean;
  }>({ state: "idle", error: "", onTargetMac: false });
  private request: AbortController | null = null;
  private connection: LoginTerminalConnection | null = null;
  private readonly requests = new Set<Promise<void>>();
  private size = { rows: 24, cols: 80 };

  constructor(
    private readonly computerId: string,
    private readonly agentKey: string,
    private readonly login: () => string | null,
    private readonly port: Pick<AgentManagementPort, "agentLoginTerminal">,
    private readonly transport: LoginTerminalPort,
    private readonly localDigest?: () => string,
  ) {}

  attach(rows: number, cols: number, onData: (data: Uint8Array) => void): void {
    this.detach();
    const login = this.login();
    if (!login) {
      this.store.state = "error";
      this.store.error = t("computers.management.loginTerminal.unavailable");
      return;
    }
    const request = new AbortController();
    this.request = request;
    this.size = { rows, cols };
    this.store.state = "connecting";
    this.store.error = "";
    this.store.onTargetMac = false;
    const pending = this.connect(login, request, onData);
    this.requests.add(pending);
    void pending.finally(() => this.requests.delete(pending));
  }

  private async connect(
    login: string,
    request: AbortController,
    onData: (data: Uint8Array) => void,
  ): Promise<void> {
    try {
      const callbacks: Parameters<LoginTerminalPort["connect"]>[2] = {
        open: () => {
          if (!request.signal.aborted) this.store.state = "connected";
        },
        data: (data) => {
          if (!request.signal.aborted) onData(data);
        },
        close: (code) => {
          if (request.signal.aborted) return;
          this.connection = null;
          if (code === 1000) this.store.state = "closed";
          else {
            this.store.state = "error";
            this.store.error =
              code === 4001
                ? t("computers.management.loginTerminal.connectedElsewhere")
                : code === 4002
                  ? t("computers.management.loginTerminal.outputInterrupted")
                  : t("computers.management.loginTerminal.disconnected");
          }
        },
        error: () => {
          if (request.signal.aborted) return;
          this.connection = null;
          this.store.state = "error";
          this.store.error = t("computers.management.loginTerminal.connectFailed");
        },
      };
      const { computerId, agentKey } = this;
      if (this.localDigest) {
        const bridge = await localLoginTerminal(computerId);
        if (request.signal.aborted) return;
        this.connection = bridge.connect({
          computerId, agentKey, loginId: login, adapterDigest: this.localDigest(), ...this.size,
        }, callbacks);
      } else {
        const grant = await this.port.agentLoginTerminal(computerId, agentKey, login, request.signal);
        if (request.signal.aborted) return;
        this.connection = this.transport.connect(grant, this.size, callbacks);
      }
    } catch (error) {
      if (request.signal.aborted) return;
      this.store.state = "error";
      this.store.error = error instanceof TerminalOpenError
        ? t("computers.management.loginTerminal.connectFailed")
        : errorMessage(error);
      this.store.onTargetMac = error instanceof TargetMacLoginError;
    }
  }

  write(data: Uint8Array): void {
    this.connection?.write(data);
  }

  resize(rows: number, cols: number): void {
    this.size = { rows, cols };
    this.connection?.resize(rows, cols);
  }

  detach(): void {
    this.request?.abort();
    this.request = null;
    this.connection?.close();
    this.connection = null;
    this.store.state = "idle";
    this.store.error = "";
    this.store.onTargetMac = false;
  }

  async settled(): Promise<void> {
    await Promise.allSettled([...this.requests]);
  }
}
