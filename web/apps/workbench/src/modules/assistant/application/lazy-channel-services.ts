import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { retryDynamicImport } from "../../../shared/preloadableLazy";
import type { FeishuResourcesController, RegistrationController } from "../contract";
import type { FeishuResourcesState } from "../domain/feishu-resources";
import type { RegistrationBrand, RegistrationState } from "../domain/registration";
import type { TelegramController, TelegramState } from "../domain/telegram";
import type {
  FeishuResourcesService,
  MutableFeishuResourcesState,
} from "./feishu-resources-service";
import type {
  MutableRegistrationState,
  RegistrationService,
} from "./registration-service";
import type { MutableTelegramState, TelegramService } from "./telegram-service";

export type DisposableRegistrationController = RegistrationController & { dispose(): void };
export type DisposableFeishuResourcesController = FeishuResourcesController & { dispose(): void };
export type DisposableTelegramController = TelegramController & { dispose(): void };

/**
 * Keeps the channel setup state machines out of the shared Workbench shell until
 * a channel dialog is actually opened or preloaded. The Valtio store proxy stays
 * stable across lazy instantiation so existing `useSnapshot` bindings continue
 * receiving updates seamlessly.
 */
export function createLazyRegistrationService(
  create: (
    Service: typeof RegistrationService,
    state: MutableRegistrationState,
  ) => RegistrationService,
  load: () => Promise<typeof RegistrationService> = () =>
    retryDynamicImport(() => import("./registration-service")).then((m) => m.RegistrationService),
): DisposableRegistrationController {
  const state = proxy<MutableRegistrationState>({
    open: false,
    brand: "feishu",
    status: "idle",
    registration: null,
    remainingSeconds: 0,
    error: null,
    canRetry: false,
  });
  let real: RegistrationService | null = null;
  let loading: Promise<void> | null = null;
  let pendingOpen: { brand: RegistrationBrand } | null = null;
  let disposed = false;

  const ensureLoaded = (): void => {
    if (disposed || real || loading) return;
    loading = load().then(
      (Service) => {
        loading = null;
        if (disposed) return;
        real = create(Service, state);
        if (pendingOpen) {
          const target = pendingOpen;
          pendingOpen = null;
          // RegistrationService.open guards against state.open already being true.
          state.open = false;
          real.open(target.brand);
        }
      },
      (error) => {
        loading = null;
        if (disposed || !state.open) return;
        pendingOpen = null;
        state.status = "idle";
        state.error = errorMessage(error, t("assistant.errors.dokodUnavailable"));
        state.canRetry = true;
      },
    );
  };

  const open = (brand: RegistrationBrand = "feishu"): void => {
    if (disposed) return;
    if (real) {
      real.open(brand);
      return;
    }
    if (state.open && pendingOpen?.brand === brand && loading) return;
    state.open = true;
    state.brand = brand;
    state.status = "starting";
    state.error = null;
    state.canRetry = false;
    pendingOpen = { brand };
    ensureLoaded();
  };

  return {
    store: state as RegistrationState,
    open,
    close() {
      pendingOpen = null;
      if (real) {
        real.close();
        return;
      }
      state.open = false;
      state.status = "idle";
      state.error = null;
      state.canRetry = false;
    },
    restart() {
      if (real) {
        real.restart();
        return;
      }
      if (state.open) {
        pendingOpen = null;
        open(state.brand);
      }
    },
    retry() {
      if (real) {
        real.retry();
        return;
      }
      if (state.open) {
        pendingOpen = null;
        open(state.brand);
      }
    },
    dispose() {
      disposed = true;
      pendingOpen = null;
      real?.dispose();
    },
  };
}

export function createLazyFeishuResourcesService(
  create: (
    Service: typeof FeishuResourcesService,
    state: MutableFeishuResourcesState,
  ) => FeishuResourcesService,
  load: () => Promise<typeof FeishuResourcesService> = () =>
    retryDynamicImport(() => import("./feishu-resources-service")).then(
      (m) => m.FeishuResourcesService,
    ),
): DisposableFeishuResourcesController {
  const state = proxy<MutableFeishuResourcesState>({
    open: false,
    brand: "feishu",
    connectionId: "",
    authorization: null,
    watchingFlow: false,
    busy: false,
    error: "",
    additionalScopesText: "",
  });
  let real: FeishuResourcesService | null = null;
  let loading: Promise<void> | null = null;
  let pendingOpen: { connectionId: string; brand: RegistrationBrand } | null = null;
  let pendingPreloadId = "";
  let disposed = false;

  const ensureLoaded = (): void => {
    if (disposed || real || loading) return;
    loading = load().then(
      (Service) => {
        loading = null;
        if (disposed) return;
        real = create(Service, state);
        if (pendingOpen) {
          const target = pendingOpen;
          pendingOpen = null;
          pendingPreloadId = "";
          real.open(target.connectionId, target.brand);
        } else if (pendingPreloadId && !state.open) {
          const id = pendingPreloadId;
          pendingPreloadId = "";
          real.preload(id);
        }
      },
      (error) => {
        loading = null;
        pendingPreloadId = "";
        if (disposed || !state.open) return;
        pendingOpen = null;
        state.busy = false;
        state.error = errorMessage(error, t("assistant.errors.dokodUnavailable"));
      },
    );
  };

  const open = (connectionId: string, brand: RegistrationBrand = "feishu"): void => {
    if (disposed) return;
    if (real) {
      real.open(connectionId, brand);
      return;
    }
    pendingPreloadId = "";
    Object.assign(state, {
      open: true,
      brand,
      connectionId,
      authorization: null,
      watchingFlow: false,
      busy: true,
      error: "",
      additionalScopesText: "",
    });
    pendingOpen = { connectionId, brand };
    ensureLoaded();
  };

  return {
    store: state as FeishuResourcesState,
    preload(id: string) {
      if (disposed || state.open) return;
      if (real) {
        real.preload(id);
        return;
      }
      pendingPreloadId = id;
      ensureLoaded();
    },
    open,
    close() {
      pendingOpen = null;
      pendingPreloadId = "";
      if (real) {
        real.close();
        return;
      }
      state.open = false;
      state.busy = false;
      state.error = "";
    },
    authorize() {
      real?.authorize();
    },
    retry() {
      if (real) {
        real.retry();
        return;
      }
      if (state.open && state.connectionId) {
        open(state.connectionId, state.brand);
      }
    },
    reauthorize() {
      real?.reauthorize();
    },
    changeAdditionalScopes(text: string) {
      if (real) {
        real.changeAdditionalScopes(text);
        return;
      }
      state.additionalScopesText = text;
      state.error = "";
    },
    extend() {
      real?.extend();
    },
    dispose() {
      disposed = true;
      pendingOpen = null;
      pendingPreloadId = "";
      real?.dispose();
    },
  };
}

export function createLazyTelegramService(
  create: (Service: typeof TelegramService, state: MutableTelegramState) => TelegramService,
  load: () => Promise<typeof TelegramService> = () =>
    retryDynamicImport(() => import("./telegram-service")).then((m) => m.TelegramService),
): DisposableTelegramController {
  const state = proxy<MutableTelegramState>({
    open: false,
    busy: false,
    connectionId: "",
    replacing: false,
    mode: "manual",
    managedEnabled: false,
    managed: null,
    managedRemainingSeconds: 0,
    botToken: "",
    registration: null,
    error: "",
    receiverConflict: false,
  });
  let real: TelegramService | null = null;
  let loading: Promise<void> | null = null;
  let pendingOpen: { connectionId?: string; options?: { replacing?: boolean } } | null = null;
  let pendingPreloadId = "";
  let disposed = false;

  const ensureLoaded = (): void => {
    if (disposed || real || loading) return;
    loading = load().then(
      (Service) => {
        loading = null;
        if (disposed) return;
        real = create(Service, state);
        if (pendingOpen) {
          const target = pendingOpen;
          pendingOpen = null;
          pendingPreloadId = "";
          real.open(target.connectionId, target.options);
        } else if (pendingPreloadId && !state.open) {
          const id = pendingPreloadId;
          pendingPreloadId = "";
          real.preload(id);
        }
      },
      (error) => {
        loading = null;
        pendingPreloadId = "";
        if (disposed || !state.open) return;
        pendingOpen = null;
        state.busy = false;
        if (!state.connectionId && state.mode === "checking") {
          state.mode = "managed";
        }
        state.error = errorMessage(error, t("assistant.errors.dokodUnavailable"));
      },
    );
  };

  const open = (connectionId?: string, options?: { replacing?: boolean }): void => {
    if (disposed) return;
    if (real) {
      real.open(connectionId, options);
      return;
    }
    const id = connectionId?.trim() ?? "";
    pendingPreloadId = "";
    Object.assign(state, {
      open: true,
      busy: true,
      connectionId: id,
      replacing: Boolean(id && options?.replacing),
      mode: id ? "manual" : "checking",
      managedEnabled: false,
      managed: null,
      managedRemainingSeconds: 0,
      botToken: "",
      registration: null,
      error: "",
      receiverConflict: false,
    });
    pendingOpen = { connectionId, options };
    ensureLoaded();
  };

  return {
    store: state as TelegramState,
    preload(id: string) {
      if (disposed || state.open) return;
      if (real) {
        real.preload(id);
        return;
      }
      pendingPreloadId = id;
      ensureLoaded();
    },
    open,
    startReplacing() {
      real?.startReplacing();
    },
    async replaceCredentials() {
      return real ? real.replaceCredentials() : false;
    },
    close() {
      pendingOpen = null;
      pendingPreloadId = "";
      if (real) {
        real.close();
        return;
      }
      state.open = false;
      state.busy = false;
      state.replacing = false;
      state.botToken = "";
      state.error = "";
    },
    switchMode(mode) {
      real?.switchMode(mode);
    },
    async restartManaged() {
      if (real) {
        await real.restartManaged();
        return;
      }
      if (state.open) {
        open(state.connectionId || undefined, { replacing: state.replacing });
      }
    },
    changeToken(token) {
      if (real) {
        real.changeToken(token);
        return;
      }
      state.botToken = token;
      state.error = "";
    },
    async submit() {
      await real?.submit();
    },
    async restart(options) {
      await real?.restart(options);
    },
    async reload() {
      if (real) {
        await real.reload();
        return;
      }
      if (state.open) {
        open(state.connectionId || undefined, { replacing: state.replacing });
      }
    },
    dispose() {
      disposed = true;
      pendingOpen = null;
      pendingPreloadId = "";
      real?.dispose();
    },
  };
}
