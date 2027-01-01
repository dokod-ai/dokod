import { ensureI18nNamespaces } from "../../i18n";
import { preloadableLazy } from "../../shared/preloadableLazy";

const drivePage = preloadableLazy(async () => {
  const [{ DrivePage }] = await Promise.all([
    import("./presentation/DrivePage"),
    ensureI18nNamespaces(["drive"]),
  ]);
  return { default: DrivePage };
}, "assets");
const driveUploads = preloadableLazy(async () => {
  const [{ DriveUploads }] = await Promise.all([
    import("./presentation/DriveUploads"),
    ensureI18nNamespaces(["drive"]),
  ]);
  return { default: DriveUploads };
});
export const DrivePage = drivePage.Component;
export const DriveUploads = driveUploads.Component;
export function preloadDrivePage(): Promise<void> {
  return Promise.all([drivePage.preload(), driveUploads.preload()]).then(() => undefined);
}
export {
  DriveItemViewerDialogGate as DriveItemViewerDialog,
  preloadDriveItemViewerDialog,
} from "./presentation/DriveItemViewerDialogGate";
export { DriveMentionPill } from "./presentation/DriveMentionPill";
export { DriveSaveAction, useDriveSave } from "./presentation/DriveSaveAction";
