/**
 * Writing-system bucket used to pick a reader font stack.
 * Latin (and anything unmapped) uses Literata; other values select a Noto family.
 */
export type TextScript =
  | "latin"
  | "arabic"
  | "hebrew"
  | "devanagari"
  | "thai"
  | "cjk-sc"
  | "cjk-tc"
  | "cjk-jp"
  | "cjk-kr"
  | "auto";

const ARABIC = new Set([
  "ar",
  "arb",
  "arz",
  "apc",
  "ary",
  "afb",
  "ajp",
  "acm",
  "ayl",
  "acw",
  "aeb",
  "ars",
  "shu",
  "fa",
  "pes",
  "prs",
  "ur",
  "pnb",
  "ps",
  "sd",
  "ug",
  "ckb",
  "mzn",
  "glk",
  "ks",
  "bal",
  "haz",
  "snd",
]);

const HEBREW = new Set(["he", "iw", "yi", "ji", "hbo", "lad"]);

const DEVANAGARI = new Set([
  "hi",
  "mr",
  "ne",
  "sa",
  "san",
  "mai",
  "bho",
  "new",
  "kok",
  "doi",
  "awa",
  "bra",
  "mag",
  "raj",
  "anp",
]);

const THAI = new Set(["th", "tts"]);

const CJK_SC = new Set([
  "zh",
  "zh-cn",
  "zh-hans",
  "zh-sg",
  "cmn",
  "wuu",
  "nan",
  "hak",
  "cdo",
  "cjy",
  "gan",
  "hsn",
]);

const CJK_TC = new Set([
  "zh-tw",
  "zh-hk",
  "zh-mo",
  "zh-hant",
  "yue",
  "lzh",
]);

const CJK_JP = new Set(["ja", "jpn"]);

const CJK_KR = new Set(["ko", "kor"]);

/**
 * Map a Wiktionary / BCP-47 language code to a reader font script.
 * Unknown codes default to latin (Literata). `?` (Any) uses a multi-script stack.
 */
export function textScript(languageCode: string): TextScript {
  if (!languageCode || languageCode === "?") return "auto";

  const lower = languageCode.toLowerCase();
  if (CJK_TC.has(lower)) return "cjk-tc";
  if (CJK_SC.has(lower)) return "cjk-sc";
  if (CJK_JP.has(lower)) return "cjk-jp";
  if (CJK_KR.has(lower)) return "cjk-kr";

  const base = lower.split("-")[0] ?? lower;
  if (ARABIC.has(base) || ARABIC.has(lower)) return "arabic";
  if (HEBREW.has(base) || HEBREW.has(lower)) return "hebrew";
  if (DEVANAGARI.has(base) || DEVANAGARI.has(lower)) return "devanagari";
  if (THAI.has(base) || THAI.has(lower)) return "thai";
  if (CJK_JP.has(base)) return "cjk-jp";
  if (CJK_KR.has(base)) return "cjk-kr";
  if (base === "zh") return "cjk-sc";

  return "latin";
}
