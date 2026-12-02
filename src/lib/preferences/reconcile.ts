import type { PaletteId } from "@/lib/palette";

/**
 * Pure preference sync rules. localStorage is applied by the caller.
 *
 * A dirty local edit wins over a pull. A push sends the server `updatedAt`
 * this edit was based on. The server rejects that push when its row is newer.
 */

export type PreferenceValues = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  palette: PaletteId;
};

export type LocalPreferences = PreferenceValues & {
  /** Server `updated_at` last accepted. Null until a server row has been accepted. */
  updatedAt: string | null;
  dirty: boolean;
  /**
   * Guest is null. Absent on a record written before owners were split.
   * Sync pushes a dirty record only while this owner is the signed-in user.
   */
  ownerId?: string | null;
};

function sameOwner(local: LocalPreferences): { ownerId?: string | null } {
  return local.ownerId === undefined ? {} : { ownerId: local.ownerId };
}

export type ServerPreferences = PreferenceValues & {
  updatedAt: string;
};

export type PreferencePushBody = PreferenceValues & {
  updatedAt: string | null;
};

export function reconcilePull(
  local: LocalPreferences,
  server: ServerPreferences | null,
): LocalPreferences {
  if (local.dirty || !server) return local;
  return {
    language: server.language,
    languageLabel: server.languageLabel || server.language,
    highlighting: server.highlighting,
    palette: server.palette,
    updatedAt: server.updatedAt,
    dirty: false,
    ...sameOwner(local),
  };
}

/**
 * Accept when this client has seen a server time at least as new as the row.
 * A missing server row is an insert. A client that has never seen the row
 * must not overwrite one.
 */
export function preferencePushVerdict(
  clientUpdatedAt: string | null,
  serverUpdatedAt: string | null,
): "accept" | "reject" {
  if (serverUpdatedAt == null) return "accept";
  if (clientUpdatedAt == null) return "reject";
  const serverMs = Date.parse(serverUpdatedAt);
  const clientMs = Date.parse(clientUpdatedAt);
  if (Number.isNaN(serverMs) || Number.isNaN(clientMs)) return "reject";
  if (serverMs > clientMs) return "reject";
  return "accept";
}

/**
 * After a rejected push, a clean client takes the server row. A dirty client
 * keeps its values and moves `updatedAt` up to the server time, so the next
 * push is not rejected again for a base it can never catch.
 */
export function reconcileRejectedPush(
  local: LocalPreferences,
  server: ServerPreferences,
): LocalPreferences {
  if (!local.dirty) {
    return {
      language: server.language,
      languageLabel: server.languageLabel || server.language,
      highlighting: server.highlighting,
      palette: server.palette,
      updatedAt: server.updatedAt,
      dirty: false,
      ...sameOwner(local),
    };
  }
  return {
    language: local.language,
    languageLabel: local.languageLabel,
    highlighting: local.highlighting,
    palette: local.palette,
    updatedAt: server.updatedAt,
    dirty: true,
    ...sameOwner(local),
  };
}

/**
 * The write succeeded. If the user edited again while it was in flight, keep
 * those values dirty and move the base forward to the time just written, so
 * the next push is not rejected for this device's own update.
 */
export function notePreferencePushAccepted(
  local: LocalPreferences,
  sent: LocalPreferences,
  serverUpdatedAt: string,
): LocalPreferences {
  const unchanged =
    local.language === sent.language &&
    local.languageLabel === sent.languageLabel &&
    local.highlighting === sent.highlighting &&
    local.palette === sent.palette &&
    local.dirty === sent.dirty &&
    local.updatedAt === sent.updatedAt;
  if (unchanged) {
    return {
      language: sent.language,
      languageLabel: sent.languageLabel,
      highlighting: sent.highlighting,
      palette: sent.palette,
      updatedAt: serverUpdatedAt,
      dirty: false,
      ...sameOwner(local),
    };
  }
  return { ...local, updatedAt: serverUpdatedAt, dirty: true };
}

/** Clean records are not pushed, so a reset cannot recreate the server row. */
export function preferencePushBody(
  local: LocalPreferences,
): PreferencePushBody | null {
  if (!local.dirty) return null;
  return {
    language: local.language,
    languageLabel: local.languageLabel,
    highlighting: local.highlighting,
    palette: local.palette,
    updatedAt: local.updatedAt,
  };
}
