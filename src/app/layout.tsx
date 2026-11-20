import type { Metadata } from "next";
import { Literata } from "next/font/google";
import "./globals.css";

const literata = Literata({
  subsets: ["latin", "latin-ext"],
  variable: "--font-literata",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Glossamer",
  description:
    "Read texts in another language with Wiktionary definitions beside the page.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={literata.variable}>
      <body>{children}</body>
    </html>
  );
}
