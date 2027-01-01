import { useDokodI18n } from "../../../i18n";
import { DetailHover } from "./DetailHover";

export function CreditsLabel({ paid, onClick }: { paid?: boolean; onClick?: () => void }) {
  const { t } = useDokodI18n();
  const help = paid === undefined ? "common.credits.help"
    : paid ? "accountCenter.creditsAfterMinutes" : "accountCenter.topupFree";
  return (
    <DetailHover label={t("common.credits.availableLabel")} onClick={onClick} compact={paid !== undefined}>
      <p>{t(help)}</p>
    </DetailHover>
  );
}
