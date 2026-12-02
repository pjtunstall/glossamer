import { describe, expect, it } from "vitest";
import {
  notePreferencePushAccepted,
  preferencePushBody,
  preferencePushVerdict,
  reconcilePull,
  reconcileRejectedPush,
  type LocalPreferences,
  type ServerPreferences,
} from "./reconcile";

const base = "2026-01-01T00:00:00.000Z";
const newer = "2026-06-01T00:00:00.000Z";

function local(patch: Partial<LocalPreferences> = {}): LocalPreferences {
  return {
    language: "la",
    languageLabel: "Latin",
    highlighting: false,
    palette: "sand",
    updatedAt: base,
    dirty: false,
    ...patch,
  };
}

function server(patch: Partial<ServerPreferences> = {}): ServerPreferences {
  return {
    language: "en",
    languageLabel: "English",
    highlighting: true,
    palette: "sand",
    updatedAt: newer,
    ...patch,
  };
}

describe("preference pull", () => {
  it("keeps a dirty local edit ahead of a newer server row", () => {
    const dirty = local({ dirty: true, highlighting: false });
    expect(reconcilePull(dirty, server())).toEqual(dirty);
  });

  it("keeps the owner when the server row replaces a clean record", () => {
    expect(reconcilePull(local({ ownerId: "user-a" }), server())).toMatchObject({
      language: "en",
      dirty: false,
      ownerId: "user-a",
    });
  });

  it("accepts the server row when the local record is clean", () => {
    expect(reconcilePull(local(), server())).toEqual({
      language: "en",
      languageLabel: "English",
      highlighting: true,
      palette: "sand",
      updatedAt: newer,
      dirty: false,
    });
  });
});

describe("preference push", () => {
  it("rejects a push that saw an older updatedAt", () => {
    expect(preferencePushVerdict(base, newer)).toBe("reject");
    expect(preferencePushVerdict(newer, newer)).toBe("accept");
    expect(preferencePushVerdict(null, null)).toBe("accept");
    expect(preferencePushVerdict(null, newer)).toBe("reject");
  });

  it("rebases a dirty edit onto the server time and adopts a clean row", () => {
    const dirty = local({ dirty: true });
    const rebased = reconcileRejectedPush(dirty, server());
    expect(rebased).toEqual({ ...dirty, updatedAt: newer, dirty: true });
    expect(preferencePushVerdict(rebased.updatedAt, newer)).toBe("accept");
    expect(reconcileRejectedPush(local(), server())).toMatchObject({
      language: "en",
      highlighting: true,
      updatedAt: newer,
      dirty: false,
    });
  });

  it("does not push a clean record", () => {
    expect(preferencePushBody(local())).toBeNull();
    expect(preferencePushBody(local({ dirty: true }))).toEqual({
      language: "la",
      languageLabel: "Latin",
      highlighting: false,
      palette: "sand",
      updatedAt: base,
    });
  });

  it("clears the dirty flag after the sent edit is accepted", () => {
    const sent = local({ dirty: true, highlighting: false });
    expect(notePreferencePushAccepted(sent, sent, newer)).toEqual({
      ...sent,
      updatedAt: newer,
      dirty: false,
    });
  });

  it("keeps a dirty palette and takes a clean one from the server", () => {
    const dirty = local({ dirty: true, palette: "ash" });
    expect(reconcilePull(dirty, server({ palette: "sand" })).palette).toBe("ash");
    expect(reconcilePull(local(), server({ palette: "ash" })).palette).toBe("ash");
  });

  it("keeps a newer edit made while the push was in flight", () => {
    const sent = local({ dirty: true, highlighting: false });
    const edited = local({ dirty: true, highlighting: true });
    expect(notePreferencePushAccepted(edited, sent, newer)).toEqual({
      ...edited,
      updatedAt: newer,
    });
  });
});
