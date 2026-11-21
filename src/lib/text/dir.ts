const RTL_CODES = new Set([
  "ar",
  "he",
  "fa",
  "ur",
  "yi",
  "ps",
  "sd",
  "ug",
  "dv",
  "ckb",
  "syr",
]);

export function textDirection(languageCode: string): "rtl" | "ltr" {
  const base = languageCode.toLowerCase().split("-")[0] ?? languageCode;
  return RTL_CODES.has(base) ? "rtl" : "ltr";
}
