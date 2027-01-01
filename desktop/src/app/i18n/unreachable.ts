import { parseLocale, type Locale } from "./locale.ts";

/** Said by the preload when the main process does not answer. It stands apart so that no page loads every message for it. */
const unreachable: Readonly<Record<Locale, string>> = {
  en: "Couldn’t reach the app. Reopen dokod and try again.",
  ja: "アプリに接続できませんでした。dokodを開き直して、もう一度お試しください。",
  es: "No se ha podido contactar con la app. Vuelve a abrir dokod e inténtalo de nuevo.",
  "pt-BR": "Não foi possível contatar o app. Abra o dokod novamente e tente de novo.",
  ko: "앱에 연결할 수 없습니다. dokod를 다시 연 다음 시도하세요.",
  de: "Die App ist nicht erreichbar. Öffne dokod erneut und versuche es noch einmal.",
  "zh-CN": "无法联系客户端，请重新打开 dokod 后重试。",
  "zh-TW": "無法聯絡應用程式，請重新開啟 dokod 後再試一次。",
  fr: "Impossible de joindre l’app. Rouvrez dokod et réessayez.",
  it: "Impossibile contattare l’app. Riapri dokod e riprova.",
  tr: "Uygulamaya ulaşılamadı. dokod’u yeniden açıp tekrar deneyin.",
  ru: "Не удалось связаться с приложением. Откройте dokod заново и повторите попытку.",
};

export function unreachableText(pageLanguage: string): string {
  return unreachable[parseLocale(pageLanguage) ?? "en"];
}
