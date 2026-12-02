import { beforeEach, describe, expect, it } from "vitest";
import { setDbUser } from "@/lib/db/schema";
import {
  holdSync,
  releaseSyncHold,
  resetSyncControlForTests,
} from "@/lib/sync/epoch";
import { scopeWritable, type DbScope } from "./scope";

function scope(userId: string | null): DbScope {
  return { db: {} as DbScope["db"], userId, epoch: 0 };
}

describe("scopeWritable", () => {
  beforeEach(() => {
    setDbUser(null);
    resetSyncControlForTests();
  });

  it("writes a signed-in click to that account until sign-out or clear begins", () => {
    setDbUser("user-a");
    resetSyncControlForTests();
    expect(scopeWritable(scope("user-a"))).toBe(true);

    holdSync("flushing");
    expect(scopeWritable(scope("user-a"))).toBe(false);

    holdSync("teardown");
    expect(scopeWritable(scope("user-a"))).toBe(false);
  });

  it("does not follow a signed-in click into the guest database after sign-out", () => {
    setDbUser("user-a");
    setDbUser(null);
    resetSyncControlForTests();
    expect(scopeWritable(scope("user-a"))).toBe(false);
  });

  it("keeps a guest click on the guest database during the sign-in prompt", () => {
    // The account is already the active user while the prompt is open.
    setDbUser("user-a");
    holdSync("sign-in-choice");
    expect(scopeWritable(scope(null))).toBe(true);
    releaseSyncHold();
  });
});