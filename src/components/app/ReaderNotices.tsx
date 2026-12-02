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
        Choose a language, paste a passage, and open the reader. Click any word
        to look it up.
      </p>
      <p>See your lookup history for definitions that you found previously.</p>
      <p>
        <strong>Highlight / Don&apos;t highlight</strong>, in the menu, toggles
        whether to mark each instance of the last word you looked up.
      </p>
      <p>
        When not signed in, everything is stored only in this browser. A text
        may be up to {limitLabel}. When signed in, your texts, lookup history,
        context sentences, and preferences are saved directly to your account.
        The first time you create an account, if this browser already has
        saved data, you can bring it into the account or discard it. Signing
        in to an account you already have does not ask. Signing out returns to
        this browser&apos;s guest library without touching your account.
      </p>
      <p>
        From the menu, <strong>Clear data</strong> wipes browser storage when
        signed out, or account data when signed in, and returns language,
        highlighting, and palette to the defaults. Close account deletes the account and does
        the same. Each asks for confirmation first. Clear data and close account
        while signed in only work within ten minutes of signing in; otherwise
        Glossamer asks you to confirm with your sign-in provider, then
        continues. Sign out does not reset the language.
      </p>
      <p>
        If you prefer not to sign in, be aware that browsers may clear local
        storage after a while without visits (e.g. Safari after about seven
        days), so you might want to keep a backup: <strong>Export</strong>{" "}
        downloads a JSON file with your saved texts, lookup history, context
        sentences, and preferences. <strong>Import</strong> replaces the data in
        this browser with a previously exported file. When signed in, it asks
        first, then replaces the account: rows that are not in the file are
        deleted.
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
