export type ResponseHeader = { key: string; value: string };

const DOCUMENT_HEADERS: ResponseHeader[] = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const HSTS: ResponseHeader = {
  key: "Strict-Transport-Security",
  value: "max-age=63072000; includeSubDomains",
};

/** Response headers for every route. HSTS is production-only so localhost is not pinned. */
export function securityHeaders(nodeEnv: string | undefined): ResponseHeader[] {
  if (nodeEnv === "production") return [...DOCUMENT_HEADERS, HSTS];
  return [...DOCUMENT_HEADERS];
}

/**
 * Document policy. Next.js reads the nonce from this header on the request
 * and applies it to its scripts. `upgrade-insecure-requests` is production-only.
 */
export function documentContentSecurityPolicy(
  nonce: string,
  nodeEnv: string | undefined,
): string {
  const script = [
    "script-src 'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    nodeEnv === "production" ? "" : "'unsafe-eval'",
  ]
    .filter(Boolean)
    .join(" ");
  const directives = [
    "default-src 'self'",
    script,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' blob: data: https://avatars.githubusercontent.com https://*.googleusercontent.com",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    nodeEnv === "production" ? "upgrade-insecure-requests" : "",
  ];
  return directives.filter(Boolean).join("; ");
}
