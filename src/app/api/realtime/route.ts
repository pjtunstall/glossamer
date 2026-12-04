import { handle } from "@upstash/realtime";
import {
  allowsUserChannel,
} from "@/lib/realtime/libraryChannel";
import { getLibraryRealtime } from "@/lib/realtime/libraryEvents";
import { privateJson, requireAccountAuth } from "@/lib/server/apiHelpers";

export const maxDuration = 300;

export const GET = handle({
  realtime: getLibraryRealtime(),
  middleware: async ({ request, channels }) => {
    const auth = await requireAccountAuth(request);
    if (!auth.ok) return auth.response;
    if (!allowsUserChannel(auth.userId, channels)) {
      return privateJson({ error: "Forbidden" }, 403);
    }
  },
});
