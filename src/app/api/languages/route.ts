import { NextResponse } from "next/server";
import { fetchLanguageOptions } from "@/lib/wiktapi/fetchLanguages";
import { WiktapiError } from "@/lib/wiktapi/shared";

const CACHE_CONTROL =
  "public, s-maxage=86400, stale-while-revalidate=604800";

export async function GET() {
  try {
    const languages = await fetchLanguageOptions();
    return NextResponse.json(
      { languages },
      { headers: { "Cache-Control": CACHE_CONTROL } },
    );
  } catch (error) {
    if (error instanceof WiktapiError) {
      return NextResponse.json(
        { error: error.message },
        {
          status: error.status,
          headers:
            error.status === 429 || error.status === 504
              ? { "Cache-Control": "no-store" }
              : undefined,
        },
      );
    }

    return NextResponse.json(
      { error: "Unexpected error fetching languages." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
