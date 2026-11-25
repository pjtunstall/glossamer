export type ResponseHeader = { key: string; value: string };

const DOCUMENT_HEADERS: ResponseHeader[] = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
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
