import {
  BOOT_PREVIEW_DRAFT_KEY,
  ROUTER_SETUP_DRAFT_KEY,
  type DraftKey,
} from "./composerDraftPersistence";
import type { ComposerDraftSlotConfig } from "./composerDraftStore";

const BOOT_PREVIEW_SLOT_CONFIG: ComposerDraftSlotConfig = {
  reserveRouterEnvelope: true,
  enforceBudgetOnAdd: false,
  preuploadEnabled: false,
  persist: false,
};

const ROUTER_SETUP_SLOT_CONFIG: ComposerDraftSlotConfig = {
  reserveRouterEnvelope: true,
  enforceBudgetOnAdd: false,
  preuploadEnabled: false,
  persist: false,
};

const ROUTER_DRAFT_SLOT_CONFIG: ComposerDraftSlotConfig = {
  reserveRouterEnvelope: true,
  enforceBudgetOnAdd: true,
  preuploadEnabled: true,
  persist: true,
};

const THREAD_SLOT_CONFIG: ComposerDraftSlotConfig = {
  reserveRouterEnvelope: false,
  enforceBudgetOnAdd: false,
  preuploadEnabled: false,
  persist: true,
};

/**
 * Outer slot-policy table mapping workbench DraftKeys to ComposerDraftSlotConfig.
 * Injected into ComposerDraftRegistry so ComposerDraftStore/Registry treat keys as opaque strings.
 */
export function workbenchDraftSlotConfig(key: DraftKey): ComposerDraftSlotConfig {
  if (key === BOOT_PREVIEW_DRAFT_KEY) return BOOT_PREVIEW_SLOT_CONFIG;
  if (key === ROUTER_SETUP_DRAFT_KEY) return ROUTER_SETUP_SLOT_CONFIG;
  if (key.startsWith("router-draft:")) return ROUTER_DRAFT_SLOT_CONFIG;
  return THREAD_SLOT_CONFIG;
}
