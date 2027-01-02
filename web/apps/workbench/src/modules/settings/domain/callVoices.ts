/** The voices doko can call with, as the voice service names them. The mobile app offers the same list. */
export const callVoices = [
  { id: "zh_female_vv_jupiter_bigtts", key: "vv" },
  { id: "zh_female_xiaohe_jupiter_bigtts", key: "xiaohe" },
  { id: "zh_male_yunzhou_jupiter_bigtts", key: "yunzhou" },
  { id: "zh_male_xiaotian_jupiter_bigtts", key: "xiaotian" },
  { id: "zh_female_tuanzi_uranus_bigtts", key: "tuanzi" },
  { id: "zh_female_sophie_uranus_bigtts", key: "sophie" },
  { id: "zh_male_liufei_uranus_bigtts", key: "liufei" },
  { id: "zh_female_cancan_uranus_bigtts", key: "cancan" },
  { id: "en_male_tim_uranus_bigtts", name: "Tim", styleKey: "usMale" },
  { id: "en_female_dacey_uranus_bigtts", name: "Dacey", styleKey: "usFemale" },
  { id: "en_female_stokie_uranus_bigtts", name: "Stokie", styleKey: "usFemale" },
  { id: "en_female_authoritative-british_uranus_bigtts", name: "Charlotte", styleKey: "ukFemale" },
] as const;

export type CallVoice = (typeof callVoices)[number]["id"];

/** A voice that is no longer offered would make every call fail, so it falls back to the default. */
export function parseCallVoice(value: unknown): CallVoice | null {
  return callVoices.find(({ id }) => id === value)?.id ?? null;
}
