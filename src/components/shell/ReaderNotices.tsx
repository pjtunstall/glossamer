"use client";

import { WIKTAPI_RATE_PER_MINUTE } from "@/lib/config";
import { textLimitLabel } from "@/lib/textLimit";
import { useMemo } from "react";

export function InfoNotice() {
  const limitLabel = useMemo(() => textLimitLabel(), []);

  return (
    <article className="info-panel" aria-labelledby="info-heading">
      <h2 id="info-heading" className="info-panel__title">
        How to use Glossamer
      </h2>
      <p>
        Pick a language, paste a passage, and open the reader. Click any word to
        look it up. There's a limit of up to {limitLabel}.
      </p>
      <p>See your lookup history for definitions you found previously.</p>
      <p>
        <strong>Highlight / Don&apos;t highlight</strong>, in the menu, toggles
        whether to mark each instance of the last word you looked up.
      </p>
      <p>
        When not signed in, your data is just saved in this browser. When signed
        in, it's uploaded to the cloud.
      </p>
      <p>
        When you sign in for the first time, you can bring any existing data
        into your new account or start with an empty account. If you don't bring
        your data, it stays in the browser, and you can return to it when you
        sign out.
      </p>
      <p>
        When you sign in again, any data in the browser stays there too, and you
        can return to it too. In this way, you can use guest-mode as a scratch
        pad.
      </p>
      <p>
        From the menu, <strong>Clear data</strong> wipes browser storage when
        signed out, or account data when signed in, and returns language,
        highlighting, and palette to the defaults.{" "}
        <strong>Close account</strong> removes your account from our servers.
        You can always make another one later.
      </p>
      <p>
        If you prefer not to sign in, be aware that browsers may clear local
        storage after a while without visits (e.g. Safari after about seven
        days), so you might want to keep a backup: <strong>Export</strong>{" "}
        downloads a JSON file with your saved texts, lookup history, context
        sentences, and preferences. When signed out, <strong>Import</strong>{" "}
        replaces the data in this browser with a previously exported file. When
        signed in, it asks first, then replaces your account data with the
        backup. A signed-in export or import needs a sign-in from the last 10
        minutes. If you signed in longer ago, you confirm with your provider,
        and then the export or the import runs.
      </p>
      <p>
        Definitions are fetched from{" "}
        <a href="https://api.wiktapi.dev" target="_blank" rel="noreferrer">
          Wiktapi
        </a>
        . Glossamer limits requests to that service to about{" "}
        {WIKTAPI_RATE_PER_MINUTE} per minute so we don’t overload the hosted
        API. If you look up many words in quick succession, a lookup may need a
        short pause or ask you to try again.
      </p>
    </article>
  );
}

export function LegalNotice() {
  return (
    <article className="info-panel" aria-labelledby="legal-heading">
      <h2 id="legal-heading" className="info-panel__title">
        Legal notice
      </h2>
      <h3 className="info-panel__subtitle">Definitions</h3>
      <p>
        Dictionary definitions shown in Glossamer come from{" "}
        <a href="https://en.wiktionary.org/" target="_blank" rel="noreferrer">
          Wiktionary
        </a>
        , and are available under the{" "}
        <a
          href="https://creativecommons.org/licenses/by-sa/4.0/"
          target="_blank"
          rel="noreferrer"
        >
          Creative Commons Attribution-ShareAlike 4.0 International
        </a>{" "}
        licence (CC BY-SA 4.0).
      </p>
      <p>
        Under that licence you are free to share and adapt the material,
        including commercially, as long as you give appropriate credit, link to
        the licence, say if changes were made, and distribute any adaptations
        under the same licence.
      </p>
      <p>
        Glossamer uses{" "}
        <a
          href="https://kaikki.org/dictionary/rawdata.html"
          target="_blank"
          rel="noreferrer"
        >
          Kaikki
        </a>
        &apos;s pre-processing of the Wiktionary data via Alex Lichter&apos;s{" "}
        <a href="https://wiktapi.dev/" target="_blank" rel="noreferrer">
          Wiktapi
        </a>{" "}
        API.
      </p>
      <h3 className="info-panel__subtitle">Fonts</h3>
      <p>
        Glossamer uses{" "}
        <a
          href="https://fonts.google.com/specimen/Literata"
          target="_blank"
          rel="noreferrer"
        >
          Literata
        </a>{" "}
        for Latin, Cyrillic, Greek, and Vietnamese text, and{" "}
        <a
          href="https://fonts.google.com/noto"
          target="_blank"
          rel="noreferrer"
        >
          Noto
        </a>{" "}
        families for Arabic (Noto Naskh Arabic), Hebrew (Noto Serif Hebrew),
        Devanagari (Noto Serif Devanagari), and Thai (Noto Serif Thai). Those
        fonts are self-hosted with the app. Chinese, Japanese, and Korean fall
        back to Noto / Source Han or other serif faces installed on the device
        (full CJK webfonts are too large to ship with the app).
      </p>
      <p>
        Literata and Noto are licensed under the{" "}
        <a href="https://openfontlicense.org/" target="_blank" rel="noreferrer">
          SIL Open Font License 1.1
        </a>
        . Copyright notices are retained in the font files, and a copy of the
        licence is included with the Glossamer source as{" "}
        <code>licenses/OFL-1.1.txt</code>.
      </p>
    </article>
  );
}
