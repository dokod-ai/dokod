import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  Card,
  CardDescription,
  CardTitle,
} from "@dokod/ui-system/components/card";
import { UploadFolderIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";

export function DriveDropTarget({
  children,
  enabled,
  folderName,
  onDrop,
}: {
  children: ReactNode;
  enabled: boolean;
  folderName: string;
  onDrop(transfer: DataTransfer): void;
}) {
  const { t } = useDokodI18n();
  const depth = useRef(0);
  const [hovered, setHovered] = useState(false);

  const reset = useCallback(() => {
    depth.current = 0;
    setHovered(false);
  }, []);

  useEffect(() => {
    if (!enabled) reset();
  }, [enabled, reset]);

  useEffect(() => {
    const handleReset = () => reset();
    window.addEventListener("blur", handleReset);
    window.addEventListener("drop", handleReset);
    window.addEventListener("dragend", handleReset);
    return () => {
      window.removeEventListener("blur", handleReset);
      window.removeEventListener("drop", handleReset);
      window.removeEventListener("dragend", handleReset);
    };
  }, [reset]);

  function allowDrop(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes("Files")) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = enabled ? "copy" : "none";
    return true;
  }

  return (
    <section
      className="drive-main"
      aria-label={t("drive.drop.ariaLabel")}
      onDragEnter={(event) => {
        if (!allowDrop(event)) return;
        depth.current++;
        setHovered(enabled);
      }}
      onDragOver={allowDrop}
      onDragLeave={() => {
        // Moving over another child enters it before leaving the old child.
        if (depth.current > 0) depth.current--;
        if (depth.current === 0) reset();
      }}
      onDragEnd={reset}
      onDrop={(event) => {
        reset();
        if (allowDrop(event) && enabled) onDrop(event.dataTransfer);
      }}
    >
      <div className="drive-main-scroll">{children}</div>
      {enabled && hovered && (
        <div className="drive-drop-overlay" role="status">
          <Card className="drive-drop-card">
            <span className="drive-drop-icon" aria-hidden="true">
              <UploadFolderIcon size={28} />
            </span>
            <CardTitle>{t("drive.drop.releaseTitle")}</CardTitle>
            <CardDescription>
              {t("drive.drop.releaseDescription", { folderName })}
            </CardDescription>
          </Card>
        </div>
      )}
    </section>
  );
}
