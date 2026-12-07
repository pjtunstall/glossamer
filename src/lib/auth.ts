import { SESSION_RECENT_AGE_SECONDS } from "@/lib/config";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { withoutOAuthTokens } from "@/lib/authTokens";
import { assertProductionAuthUrl } from "@/lib/authUrl";
import { getSql } from "@/lib/server/postgres";
import * as schema from "@/lib/server/schema";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";

assertProductionAuthUrl(process.env);

function optionalSocial(
  idKey: string,
  secretKey: string,
): { clientId: string; clientSecret: string } | undefined {
  const clientId = process.env[idKey]?.trim();
  const clientSecret = process.env[secretKey]?.trim();
  if (!clientId || !clientSecret) return undefined;
  return { clientId, clientSecret };
}

const github = optionalSocial("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET");
const google = optionalSocial("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET");

/**
 * Better Auth — OAuth-only (GitHub + Google when credentials are set).
 * Tables live in Neon via the Drizzle adapter.
 */
export const auth = betterAuth({
  database: drizzleAdapter(getSql(), {
    provider: "pg",
    schema,
  }),
  socialProviders: {
    ...(github ? { github } : {}),
    ...(google ? { google } : {}),
  },
  session: {
    // Better Auth's name for this window. The app calls it a recent session.
    freshAge: SESSION_RECENT_AGE_SECONDS,
  },
  databaseHooks: {
    account: {
      create: {
        before: async (account) => ({ data: withoutOAuthTokens(account) }),
      },
      update: {
        before: async (account) => ({ data: withoutOAuthTokens(account) }),
      },
    },
  },
  user: {
    deleteUser: {
      enabled: true,
      beforeDelete: async (user) => {
        await emitLibraryChange(user.id, { scope: "library" });
      },
    },
  },
  plugins: [nextCookies()],
  advanced: {
    database: {
      joins: true,
    },
  },
});

export type Session = typeof auth.$Infer.Session;

export const oauthProvidersConfigured = {
  github: Boolean(github),
  google: Boolean(google),
};
