import { useMemo } from "react";
import type { WorkspaceFileViewerMediaLabels } from "@dokod/file-viewer/react";
import { useDokodI18n } from "../i18n";

export function useWorkbenchMediaLabels(): WorkspaceFileViewerMediaLabels {
  const { t } = useDokodI18n();
  return useMemo(
    () => ({
      play: t("common.mediaPlayer.play"),
      pause: t("common.mediaPlayer.pause"),
      mute: t("common.mediaPlayer.mute"),
      unmute: t("common.mediaPlayer.unmute"),
      volume: t("common.mediaPlayer.volume"),
      seek: t("common.mediaPlayer.seek"),
      enterFullscreen: t("common.mediaPlayer.enterFullscreen"),
      exitFullscreen: t("common.mediaPlayer.exitFullscreen"),
      enterPictureInPicture: t("common.mediaPlayer.enterPictureInPicture"),
      exitPictureInPicture: t("common.mediaPlayer.exitPictureInPicture"),
      playingInPictureInPicture: t("common.mediaPlayer.playingInPictureInPicture"),
      moreOptions: t("common.mediaPlayer.moreOptions"),
      playbackSpeed: t("common.mediaPlayer.playbackSpeed"),
      playbackSpeedNormal: t("common.mediaPlayer.playbackSpeedNormal"),
      download: t("common.mediaPlayer.download"),
    }),
    [t],
  );
}
