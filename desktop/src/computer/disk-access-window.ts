import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { nativeImage, BrowserWindow, screen, shell } from "electron";
import { locale, onLocaleChange, text } from "../app/i18n/current.ts";
import { installedComputer } from "../../daemon/src/computer/installed.ts";
import { readComponentRelease } from "../../daemon/src/computer/release.ts";
import { checkDiskAccess } from "../../daemon/src/computer/disk-access.ts";
import { ControlError } from "../../daemon/src/control-contract.ts";
import { supportDirectory } from "../../daemon/src/paths.ts";

const settings = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

export async function diskAccess(signal: AbortSignal, interactive: boolean) {
  const release = await readComponentRelease(join(process.resourcesPath, "components.json"));
  const component = await installedComputer(supportDirectory(), release.version);
  if (!component) throw new ControlError("FAILED_PRECONDITION", "Computer is not installed");
  const access = await checkDiskAccess(component.access, signal);
  if (!interactive || access.fullDiskAccess === "granted") return access;

  const icon = nativeImage.createFromPath(join(import.meta.dirname, "../build/icon.iconset/icon_128x128.png"));
  signal.throwIfAborted();
  const width = 356, height = 450;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const panel = new BrowserWindow({
    title: "dokod Computer", show: false, alwaysOnTop: true,
    frame: false, resizable: false, fullscreenable: false, skipTaskbar: true,
    width, height, x: area.x + area.width - width - 18, y: area.y + Math.round((area.height - height) / 2),
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: join(import.meta.dirname, "disk-access-preload.cjs"),
    },
  });
  const closed = new AbortController();
  const watching = AbortSignal.any([signal, closed.signal]);
  panel.once("closed", () => closed.abort());
  const contents = panel.webContents;
  contents.once("render-process-gone", () => closed.abort());
  const openSettings = () => {
    void shell.openExternal(settings).catch(() => {
      if (!contents.isDestroyed()) contents.send("settings-unavailable");
    });
  };
  const sendText = () => { contents.send("text", locale, { ...text.diskAccess, later: text.later }); };
  contents.ipc.on("height", (_, content: number) => {
    const fitted = Math.min(content, area.height);
    panel.setBounds({ ...panel.getBounds(), height: fitted });
    if (panel.isVisible()) return;
    panel.setPosition(panel.getPosition()[0]!, area.y + Math.round((area.height - fitted) / 2));
    panel.showInactive();
    openSettings();
  });
  contents.ipc.on("settings", openSettings);
  contents.ipc.on("reveal", () => shell.showItemInFolder(component.bundle));
  contents.ipc.on("drag", () => contents.startDrag({ file: component.bundle, icon: icon.resize({ width: 40 }) }));
  contents.ipc.on("cancel", () => panel.close());
  try {
    await panel.loadFile(join(import.meta.dirname, "disk-access.html"));
    watching.throwIfAborted();
    contents.send("icon", icon.toDataURL());
    sendText();
    panel.once("closed", onLocaleChange(sendText));
    for (;;) {
      await delay(1000, undefined, { signal: watching });
      const state = await checkDiskAccess(component.access, watching);
      watching.throwIfAborted();
      if (state.fullDiskAccess === "granted") return state;
    }
  } finally {
    if (!panel.isDestroyed()) panel.destroy();
  }
}
