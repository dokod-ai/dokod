import { useEffect, useRef } from "react";
import { getActiveSurfaceKey, signalBootReady } from "../host/bootLoader";
import { signalTelemetry } from "./telemetry/signals";
import { usePaneSurface, usePaneVisibility } from "./useVisibleSnapshot";

/**
 * Signals boot readiness once the currently visible target surface has rendered
 * its real content, empty state, or retryable error state. `failed` says that what it
 * rendered is the error state, so the startup is reported as failed.
 */
export function useSurfaceBootReady(ready: boolean, failed = false): void {
  const visible = usePaneVisibility();
  const surface = usePaneSurface();
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!visible || mountedRef.current) return;
    const active = getActiveSurfaceKey();
    if (surface && active && surface !== active) return;
    mountedRef.current = true;
    signalTelemetry("page_mount_ms");
  }, [visible, surface]);

  useEffect(() => {
    if (!ready || !visible) return;
    const active = getActiveSurfaceKey();
    if (surface && active && surface !== active) return;
    if (failed) signalTelemetry("failed", { stage: "surface_data" });
    signalBootReady(surface);
  }, [ready, visible, failed, surface]);
}
