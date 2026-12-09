import { NextResponse } from "next/server";
import { isAnyLanguage } from "@/lib/languages/types";
import { allowDefineRequest, requestClientKey } from "@/lib/server/inboundLimit";
import { defineQueryError } from "@/lib/wiktapi/defineQuery";
import { entriesHaveLanguage } from "@/lib/wiktapi/entryLanguage";
import { fetchTrimmedWord } from "@/lib/wiktapi/fetchWord";
import { WiktapiError } from "@/lib/wiktapi/shared";

/** Cache at Vercel’s edge / CDN for a day; serve stale while revalidating. */
const CACHE_CONTROL =
  "public, s-maxage=86400, stale-while-revalidate=604800";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const word = searchParams.get("word")?.trim() ?? "";
  const langParam = searchParams.get("lang")?.trim() ?? "";

  const queryError = defineQueryError(word, langParam);
  if (queryError) {
    return NextResponse.json(
      { error: queryError },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!allowDefineRequest(requestClientKey(request))) {
    return NextResponse.json(
      { error: "Too many requests. Try again in a moment." },
      { status: 429, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Omit lang for Any (`?`) or when the client leaves it blank.
  const lang =
    !langParam || isAnyLanguage(langParam) ? null : langParam;

  try {
    const data = await fetchTrimmedWord(word, lang);
    const status = data.entries.length === 0 ? 404 : 200;
    // An Any hit with no language name must not sit in the CDN until the next bump.
    const cache =
      status === 404 || (lang === null && !entriesHaveLanguage(data.entries))
        ? "no-store"
        : CACHE_CONTROL;

    return NextResponse.json(data, {
      status,
      headers: {
        "Cache-Control": cache,
      },
    });
  } catch (error) {
    if (error instanceof WiktapiError) {
      return NextResponse.json(
        { error: error.message },
        {
          status: error.status,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    return NextResponse.json(
      { error: "Unexpected error fetching definition." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
