import { NextResponse } from "next/server";
import { allowDefineRequest, requestClientKey } from "@/lib/server/inboundLimit";
import { fetchLanguageOptions } from "@/lib/wiktapi/fetchLanguages";
import { WiktapiError } from "@/lib/wiktapi/shared";

const CACHE_CONTROL =
  "public, s-maxage=86400, stale-while-revalidate=604800";

export async function GET(request: Request) {
  if (!allowDefineRequest(requestClientKey(request))) {
    return NextResponse.json(
      { error: "Too many requests. Try again in a moment." },
      { status: 429, headers: { "Cache-Control": "no-store" } },
    );
  }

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
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    return NextResponse.json(
      { error: "Unexpected error fetching languages." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
