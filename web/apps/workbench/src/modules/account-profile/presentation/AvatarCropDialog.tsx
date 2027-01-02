import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";
import type { AccountProfileService, AvatarSource } from "../contract";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import "./avatarCropDialog.css";

export function AvatarCropDialog({ service }: { service: AccountProfileService }) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  return <Dialog open={!!state.source} onOpenChange={open => { if (!open) service.cancel(); }}>
    <DialogContent closeLabel={t("common.profile.closeCropLabel")} showCloseButton={!state.saving} className="dokod-dialog sm:max-w-[480px]" onEscapeKeyDown={event => { if (state.saving) event.preventDefault(); }} onPointerDownOutside={event => { if (state.saving) event.preventDefault(); }}>
      <DialogHeader><DialogTitle>{t("common.profile.cropTitle")}</DialogTitle><DialogDescription>{t("common.profile.cropDescription")}</DialogDescription></DialogHeader>
      {state.source ? <AvatarCrop key={state.source.url} source={state.source} service={service} /> : null}
    </DialogContent>
  </Dialog>;
}

/** Crop position, drag and zoom are transient presentation state. */
function AvatarCrop({ source, service }: { source: AvatarSource; service: AccountProfileService }) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const [size, setSize] = useState(280);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => { const width = element.getBoundingClientRect().width; if (width) setSize(width); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = size / Math.min(source.width, source.height) * zoom;
  const limitX = Math.max(0, (source.width * scale - size) / 2);
  const limitY = Math.max(0, (source.height * scale - size) / 2);
  const x = Math.max(-limitX, Math.min(limitX, offset.x));
  const y = Math.max(-limitY, Math.min(limitY, offset.y));
  return <div className="grid gap-4">
    <div ref={viewport} role="group" aria-label={t("common.profile.cropRegionAriaLabel")} tabIndex={state.saving ? -1 : 0} className={`relative mx-auto aspect-square w-full max-w-[320px] touch-none overflow-hidden rounded-[var(--radius-control)] bg-[var(--background-soft)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)] ${state.saving ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing"}`} onPointerDown={event => {
      if (state.saving) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x, y, startX: event.clientX, startY: event.clientY };
    }} onPointerMove={event => {
      if (!drag.current || state.saving) return;
      setOffset({ x: Math.max(-limitX, Math.min(limitX, drag.current.x + event.clientX - drag.current.startX)), y: Math.max(-limitY, Math.min(limitY, drag.current.y + event.clientY - drag.current.startY)) });
    }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onKeyDown={event => {
      if (state.saving || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      setOffset({ x: Math.max(-limitX, Math.min(limitX, x + (event.key === "ArrowLeft" ? -10 : event.key === "ArrowRight" ? 10 : 0))), y: Math.max(-limitY, Math.min(limitY, y + (event.key === "ArrowUp" ? -10 : event.key === "ArrowDown" ? 10 : 0))) });
    }}>
      <img src={source.url} alt={t("common.profile.cropImageAlt")} draggable={false} className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none" style={{ width: source.width * scale, height: source.height * scale, transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))` }} />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full border border-white/70" />
    </div>
    <label className="flex items-center gap-3 type-small text-[var(--text-secondary)]"><span>{t("common.profile.zoomLabel")}</span><input aria-label={t("common.profile.zoomAriaLabel")} data-slot="avatar-zoom" className="avatar-zoom" style={{ "--avatar-zoom-ratio": (zoom - 1) / 2 } as CSSProperties} type="range" min="1" max="3" step="0.01" value={zoom} disabled={state.saving} onChange={event => { setOffset({ x, y }); setZoom(Number(event.currentTarget.value)); }} /><span className="w-11 text-right tabular-nums"><RollingNumber value={Math.round(zoom * 100)} />%</span></label>
    {state.error ? <WorkbenchError layout="compact" message={state.error} /> : null}
    <DialogFooter><Button variant="ghost" disabled={state.saving} onClick={() => service.cancel()}>{t("common.actions.cancel")}</Button><Button disabled={state.saving} onClick={() => void service.save({ x: (source.width * scale - size) / (2 * scale) - x / scale, y: (source.height * scale - size) / (2 * scale) - y / scale, width: size / scale, height: size / scale })}><CheckIcon aria-hidden size={14} />{state.saving ? t("common.profile.saving") : t("common.actions.save")}</Button></DialogFooter>
  </div>;
}
