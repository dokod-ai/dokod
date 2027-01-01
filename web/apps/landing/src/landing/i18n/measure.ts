/* 画面里的字要先算宽度再摆位置，不等字体加载，也不量 DOM。宽度从字体算出来，换字体要重算 */

/* Dosis 700 每个字母的宽，百分之一字号 → 字母 */
const LATIN: Record<number, string> = {
  0: '¯',
  15: "'",
  18: '‘’',
  19: ',.¸¹',
  20: ' `´\u00b7',
  22: '!:;¡',
  23: 'ijìíîïĩīĭįıĵ',
  24: '|¦',
  25: 'Il¨ÌÍÎÏĨĪĬĮİĺļľ',
  28: '^',
  29: '1',
  30: '"',
  31: '_',
  32: '²',
  33: 'ª³ł',
  34: '()[]ftºţť',
  35: 'ŧ',
  36: '{}',
  37: '\\ŀ“”',
  38: 'rŕŗř',
  40: '°',
  41: '-~×',
  42: '<>sśŝşš',
  43: 'czçćĉċčźżž',
  44: '=?¢¿ĳ',
  45: '+¤',
  46: '÷',
  47: 'agxy­±àáâãäåýÿāăąĝğġģŷ–',
  48: '*Lev§èéêëēĕėęěĹĻĽĿ',
  49: '/kķĸŁ',
  50: '247o«¬»òóôõöøōŏő',
  51: '5Fð',
  52: '3STZbdhnpquµÞñùúûüþďđĥħńņňŋŚŜŞŠŢŤŦũūŭůűųŹŻŽ',
  53: '$8EÈÉÊËĒĔĖĘĚ',
  54: 'J£Ĵ',
  55: '69CKÇĆĈĊČĶ',
  56: '0BGPX¥¶ĜĞĠĢ',
  57: 'AOQRVYÀÁÂÃÄÅÒÓÔÕÖØÝĀĂĄŌŎŐŔŖŘŶŸ',
  58: 'DĎ…',
  59: 'UÐÙÚÛÜĐŨŪŬŮŰŲ',
  60: 'ß',
  61: 'HNÑĤĦŃŅŇŊ',
  64: '&',
  68: '#',
  69: 'w©®¼ŵ',
  70: 'M½',
  74: '@',
  75: 'æ—',
  79: '%ÆĲœ',
  80: 'm',
  83: '¾Œ',
  88: 'WŴ',
};
/* 西里尔字母由 Nunito 补上，字号调到 96% 和 Dosis 齐平 */
const CYRILLIC: Record<number, string> = {
  44: 'г',
  45: 'т',
  47: 'с',
  49: 'э',
  50: 'з',
  52: 'у',
  53: 'еёь',
  54: 'акхяГ',
  55: 'вч',
  57: 'блоЕЁ',
  58: 'ийнп',
  59: 'др',
  60: 'цТ',
  61: 'ъЗ',
  63: 'РУ',
  65: 'БКСХЬЭ',
  66: 'мВЯ',
  67: 'Ч',
  71: 'А',
  72: 'ИЙЛ',
  74: 'ыНП',
  75: 'О',
  77: 'ДЪ',
  78: 'юЦ',
  79: 'ж',
  80: 'фш',
  83: 'щМ',
  85: 'Ф',
  86: 'Ы',
  97: 'Ж',
  101: 'Ю',
  103: 'Ш',
  107: 'Щ',
};

const widths = new Map<string, number>();
for (const table of [LATIN, CYRILLIC]) {
  for (const [width, letters] of Object.entries(table)) {
    for (const letter of letters) widths.set(letter, Number(width) / 100);
  }
}

/* 有没有汉字、假名、谚文 */
export const wide = (s: string): boolean =>
  /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(s);

/* 简体中文的画面最先定稿，带汉字的字条沿用当时的定宽和估法；其他语言都按真宽算 */
let zh = false;
export const setZh = (on: boolean): void => {
  zh = on;
};
export const fixed = (s: string): boolean => zh && wide(s);

const letterWidth = (c: string): number =>
  widths.get(c) ?? (c >= '\uac00' && c <= '\ud7af' ? 0.92 : c > '\u2e80' ? 1 : 0.56);
const sum = (s: string, width: (c: string) => number): number => [...s].reduce((total, c) => total + width(c), 0);

export const textW = (s: string, size: number): number =>
  fixed(s)
    ? sum(s, c => (c > '\u2e80' ? 1.02 : /[ilrtfj1 ]/.test(c) ? 0.34 : 0.52)) * size
    : sum(s, letterWidth) * size * 1.015;

/* 放不下就等比缩小，返回字号 */
export const fitFs = (s: string, size: number, room: number): number =>
  zh || !s ? size : Math.min(size, (size * room) / textW(s, size));
