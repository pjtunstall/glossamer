import { AppShell } from "@/components/AppShell";
import { getConfiguredOAuthProviders } from "@/lib/auth-providers";

export default function Home() {
  const oauth = getConfiguredOAuthProviders();
  return <AppShell oauth={oauth} />;
}
