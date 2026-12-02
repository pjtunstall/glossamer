import { describe, expect, it } from "vitest";
import { accountAvatarUrl } from "./accountAvatar";

describe("accountAvatarUrl", () => {
  it("accepts GitHub and Google avatar hosts", () => {
    expect(
      accountAvatarUrl("https://avatars.githubusercontent.com/u/1?v=4"),
    ).toBe("https://avatars.githubusercontent.com/u/1?v=4");
    expect(
      accountAvatarUrl("https://lh3.googleusercontent.com/a/photo"),
    ).toBe("https://lh3.googleusercontent.com/a/photo");
  });

  it("rejects anything else", () => {
    expect(accountAvatarUrl(null)).toBeNull();
    expect(accountAvatarUrl("")).toBeNull();
    expect(accountAvatarUrl("not a url")).toBeNull();
    expect(
      accountAvatarUrl("http://avatars.githubusercontent.com/u/1"),
    ).toBeNull();
    expect(
      accountAvatarUrl("https://evil.example/avatars.githubusercontent.com"),
    ).toBeNull();
    expect(
      accountAvatarUrl("https://avatars.githubusercontent.com.evil.example/u/1"),
    ).toBeNull();
    expect(accountAvatarUrl("https://googleusercontent.com/a/photo")).toBeNull();
    expect(
      accountAvatarUrl(
        "https://user:pass@lh3.googleusercontent.com/a/photo",
      ),
    ).toBeNull();
  });
});
