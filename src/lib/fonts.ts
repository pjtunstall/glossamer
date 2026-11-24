import {
  Literata,
  Noto_Naskh_Arabic,
  Noto_Serif_Devanagari,
  Noto_Serif_Hebrew,
  Noto_Serif_Thai,
} from "next/font/google";

/**
 * Self-hosted at build time via next/font (no runtime Google Fonts requests).
 * Script-specific families use preload: false so unused ranges stay off the
 * critical path; unicode-range still lets the browser fetch what the page needs.
 *
 * CJK is not bundled: Noto Serif SC/JP/KR/TC are multi‑MB each. The reader
 * falls back to system Noto / Source Han / platform serif faces instead.
 */
export const literata = Literata({
  subsets: [
    "latin",
    "latin-ext",
    "cyrillic",
    "cyrillic-ext",
    "greek",
    "greek-ext",
    "vietnamese",
  ],
  variable: "--font-literata",
  display: "swap",
});

export const notoNaskhArabic = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  variable: "--font-noto-arabic",
  display: "swap",
  preload: false,
});

export const notoSerifHebrew = Noto_Serif_Hebrew({
  subsets: ["hebrew"],
  weight: ["400", "600", "700"],
  variable: "--font-noto-hebrew",
  display: "swap",
  preload: false,
});

export const notoSerifDevanagari = Noto_Serif_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "600", "700"],
  variable: "--font-noto-devanagari",
  display: "swap",
  preload: false,
});

export const notoSerifThai = Noto_Serif_Thai({
  subsets: ["thai"],
  weight: ["400", "600", "700"],
  variable: "--font-noto-thai",
  display: "swap",
  preload: false,
});

/** Class names that define all `--font-*` CSS variables on a root element. */
export const fontVariables = [
  literata.variable,
  notoNaskhArabic.variable,
  notoSerifHebrew.variable,
  notoSerifDevanagari.variable,
  notoSerifThai.variable,
].join(" ");
