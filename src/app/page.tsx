import { AppShell } from "@/components/AppShell";
import { getConfiguredOAuthProviders } from "@/lib/auth-providers";
import { connection } from "next/server";

/** Nonce CSP is applied per request, so this route cannot be prerendered. */
export const instant = false;

export default async function Home() {
  await connection();
  const oauth = getConfiguredOAuthProviders();
  return <AppShell oauth={oauth} />;
}
