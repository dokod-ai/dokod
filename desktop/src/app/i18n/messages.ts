import type { Locale } from "./locale.ts";
import de from "./messages/de.ts";
import en from "./messages/en.ts";
import es from "./messages/es.ts";
import fr from "./messages/fr.ts";
import it from "./messages/it.ts";
import ja from "./messages/ja.ts";
import ko from "./messages/ko.ts";
import ptBR from "./messages/pt-BR.ts";
import ru from "./messages/ru.ts";
import tr from "./messages/tr.ts";
import zhCN from "./messages/zh-CN.ts";
import zhTW from "./messages/zh-TW.ts";

/** Everything the shell itself says; a language that lacks an entry does not compile. */
export type Messages = typeof en;

export const messages: Readonly<Record<Locale, Messages>> = {
  en, ja, es, "pt-BR": ptBR, ko, de, "zh-CN": zhCN, "zh-TW": zhTW, fr, it, tr, ru,
};
