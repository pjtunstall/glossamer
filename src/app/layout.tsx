import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glossamer",
  description: "Read texts in another language with Wiktionary definitions beside the page.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
