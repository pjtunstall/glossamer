import { auth } from "@/lib/auth";
import { headers } from "next/headers";

/** Signed-in Better Auth user id, or null. */
export async function getSessionUserId(): Promise<string | null> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  return session?.user?.id ?? null;
}
