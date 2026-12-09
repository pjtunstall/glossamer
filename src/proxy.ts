import { documentContentSecurityPolicy } from "@/lib/securityHeaders";
import { readAccountSession } from "@/lib/server/apiHelpers";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_API = new Set(["/api/define", "/api/languages"]);

function isPublicApi(pathname: string): boolean {
  if (PUBLIC_API.has(pathname)) return true;
  return pathname === "/api/auth" || pathname.startsWith("/api/auth/");
}

/** 401/403 when this /api request is refused. Null when the handler may run. */
export async function accountApiGate(
  request: NextRequest,
): Promise<Response | null> {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/api/") || isPublicApi(pathname)) return null;

  const account = await readAccountSession(request);
  if (!account.ok) return account.response;

  return null;
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    const refused = await accountApiGate(request);
    if (refused) return refused;
    return NextResponse.next();
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes));
  const policy = documentContentSecurityPolicy(nonce, process.env.NODE_ENV);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
    { source: "/api/:path*" },
  ],
};
