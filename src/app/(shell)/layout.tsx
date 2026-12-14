import { AppShell } from "@/components/AppShell";
import { getConfiguredOAuthProviders } from "@/lib/auth-providers";
import { connection } from "next/server";

/**
 * Nonce CSP is applied per request, so every reader address waits for the
 * request. Navigations between those addresses reuse this layout.
 */
export const instant = false;

export default async function ShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  const oauth = getConfiguredOAuthProviders();
  return <AppShell oauth={oauth}>{children}</AppShell>;
}
