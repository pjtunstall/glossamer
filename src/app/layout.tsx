import { RealtimeRoot } from "@/components/RealtimeRoot";
import { TemporalReady } from "@/components/TemporalReady";
import { fontVariables } from "@/lib/fonts";
import { PALETTE_BOOT_SCRIPT } from "@/lib/palette";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glossamer",
  description:
    "Read texts in any language with Wiktionary definitions beside the page.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <body>
        <TemporalReady>
          <RealtimeRoot>{children}</RealtimeRoot>
        </TemporalReady>
        <Script
          id="glossamer-palette"
          strategy="beforeInteractive"
          nonce={nonce}
        >
          {PALETTE_BOOT_SCRIPT}
        </Script>
      </body>
    </html>
  );
}
