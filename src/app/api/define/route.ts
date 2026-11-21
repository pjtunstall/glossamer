import { NextResponse } from "next/server";
import { isAnyLanguage } from "@/lib/languages/types";
import { fetchTrimmedWord } from "@/lib/wiktapi/fetchWord";
import { WiktapiError } from "@/lib/wiktapi/shared";

/** Cache at Vercel’s edge / CDN for a day; serve stale while revalidating. */
const CACHE_CONTROL =
  "public, s-maxage=86400, stale-while-revalidate=604800";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const word = searchParams.get("word")?.trim() ?? "";
  const langParam = searchParams.get("lang")?.trim() ?? "";

  if (!word) {
    return NextResponse.json(
      { error: "Query param `word` is required." },
      { status: 400 },
    );
  }

  // Omit lang for Any (`?`) or when the client leaves it blank.
  const lang =
    !langParam || isAnyLanguage(langParam) ? null : langParam;

  try {
    const data = await fetchTrimmedWord(word, lang);
    const status = data.entries.length === 0 ? 404 : 200;

    return NextResponse.json(data, {
      status,
      headers: {
        "Cache-Control": CACHE_CONTROL,
      },
    });
  } catch (error) {
    if (error instanceof WiktapiError) {
      return NextResponse.json(
        { error: error.message },
        {
          status: error.status,
          headers:
            error.status === 429
              ? { "Cache-Control": "no-store" }
              : undefined,
        },
      );
    }

    return NextResponse.json(
      { error: "Unexpected error fetching definition." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
