/**
 * Neon (and `neon env pull`) still emit `sslmode=require`. Current `pg`
 * treats that as verify-full but warns that a future major will weaken it.
 * Always pin verify-full, including `disable` and `allow`, so a pulled URL
 * cannot turn certificate checks off.
 */
export function withVerifyFullSsl(connectionString: string): string {
  const url = new URL(connectionString);
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}
