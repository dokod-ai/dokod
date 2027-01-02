import { contextBridge, ipcRenderer } from "electron";

import type {
  AgentOverlayRenderState,
  AgentPointerEvent,
  GlowCutoutRect,
  GlowCutoutUpdate,
} from "./agent-overlay-state.ts";

contextBridge.exposeInMainWorld("browserAgentOverlay", {
  init: (): Promise<AgentOverlayRenderState | null> =>
    ipcRenderer.invoke("browser-agent-overlay:init"),
  onState(listener: (state: AgentOverlayRenderState) => void): () => void {
    const handle = (_event: unknown, state: AgentOverlayRenderState): void => listener(state);
    ipcRenderer.on("browser-agent-overlay:state", handle);
    return () => ipcRenderer.removeListener("browser-agent-overlay:state", handle);
  },
  onPointer(listener: (event: AgentPointerEvent) => void): () => void {
    const handle = (_event: unknown, payload: AgentPointerEvent): void => listener(payload);
    ipcRenderer.on("browser-agent-overlay:pointer", handle);
    return () => ipcRenderer.removeListener("browser-agent-overlay:pointer", handle);
  },
  onCutout(listener: (update: GlowCutoutUpdate) => void): () => void {
    const handle = (_event: unknown, payload: GlowCutoutUpdate): void => listener(payload);
    ipcRenderer.on("browser-agent-overlay:cutout", handle);
    return () => ipcRenderer.removeListener("browser-agent-overlay:cutout", handle);
  },
  takeover: (): Promise<boolean> => ipcRenderer.invoke("browser-agent-overlay:takeover"),
  handback: (): Promise<{ ok: boolean; reason?: string }> =>
    ipcRenderer.invoke("browser-agent-overlay:handback"),
  endControl: (): Promise<boolean> => ipcRenderer.invoke("browser-agent-overlay:end-control"),
  /** Tells that the user pressed the pill of a tab, how far they dragged it, in screen pixels, or that it goes back home. */
  drag(step: { type: "start" | "move" | "end" | "home"; tabId: string; dx: number; dy: number }): void {
    ipcRenderer.send("browser-agent-overlay:drag", step);
  },
  reportSize(size: { width: number; height: number; shapes?: readonly GlowCutoutRect[] }): void {
    ipcRenderer.send("browser-agent-overlay:size", size);
  },
});
