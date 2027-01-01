import { useMemo } from "react";
import type { WorkspaceFileViewerOfficeLabels } from "@dokod/file-viewer/react";
import { useDokodI18n } from "../i18n";

export function useWorkbenchOfficeLabels(): WorkspaceFileViewerOfficeLabels {
  const { t } = useDokodI18n();
  return useMemo(
    () => ({
      previous: t("common.officeViewer.previousPage"),
      next: t("common.officeViewer.nextPage"),
      current: t("common.officeViewer.currentPage"),
      zoomIn: t("common.officeViewer.zoomIn"),
      zoomOut: t("common.officeViewer.zoomOut"),
      fit: t("common.officeViewer.fit"),
      page: t("common.officeViewer.page"),
      pages: t("common.officeViewer.pages"),
      noSheets: t("common.officeViewer.noSheets"),
    }),
    [t],
  );
}
