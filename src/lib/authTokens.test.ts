import { describe, expect, it } from "vitest";
import { withoutOAuthTokens } from "./authTokens";

describe("withoutOAuthTokens", () => {
  it("clears the three token fields and leaves the rest of the row", () => {
    const row = withoutOAuthTokens({
      id: "acc",
      providerId: "github",
      accountId: "1",
      userId: "user",
      accessToken: "gho_secret",
      refreshToken: "refresh",
      idToken: "id",
      scope: "read:user",
    });

    expect(row.accessToken).toBeNull();
    expect(row.refreshToken).toBeNull();
    expect(row.idToken).toBeNull();
    expect(row.providerId).toBe("github");
    expect(row.accountId).toBe("1");
    expect(row.userId).toBe("user");
    expect(row.scope).toBe("read:user");
  });
});
