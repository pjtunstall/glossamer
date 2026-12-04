import { Realtime } from "@upstash/realtime";
import { z } from "zod";
import { getRedis } from "@/lib/redis";
import {
  LIBRARY_EVENT,
  type LibraryChanged,
  userChannel,
} from "./libraryChannel";

const STREAM_MAX_LENGTH = 500;
const STREAM_EXPIRE_SECS = 86_400;

const schema = {
  library: {
    changed: z.object({
      scope: z.enum(["texts", "lookups", "preferences", "library"]),
      language: z.string().optional(),
    }),
  },
};

function createLibraryRealtime() {
  return new Realtime({
    schema,
    redis: getRedis() ?? undefined,
    maxDurationSecs: 300,
    history: {
      maxLength: STREAM_MAX_LENGTH,
      expireAfterSecs: STREAM_EXPIRE_SECS,
    },
  });
}

let realtime: ReturnType<typeof createLibraryRealtime> | null = null;

export function getLibraryRealtime() {
  if (!realtime) realtime = createLibraryRealtime();
  return realtime;
}

/** Publish after a committed library write. A Redis failure does not throw. */
export async function emitLibraryChange(
  userId: string,
  data: LibraryChanged,
): Promise<void> {
  if (!getRedis()) return;
  try {
    await getLibraryRealtime()
      .channel(userChannel(userId))
      .emit(LIBRARY_EVENT, data);
  } catch (error) {
    console.error("library event was not published", error);
  }
}
