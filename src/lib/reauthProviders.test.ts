import { beforeEach, describe, expect, it, vi } from "vitest";

const listAccounts = vi.fn();
const social = vi.fn();

vi.mock("@/lib/auth-client", () => ({
  listAccounts: (...args: unknown[]) => listAccounts(...args),
  signIn: { social: (...args: unknown[]) => social(...args) },
}));

describe("resolveReauthProviders", () => {
  beforeEach(() => {
    listAccounts.mockReset();
    social.mockReset();
  });

  it("returns the single configured provider without listing accounts", async () => {
    const { resolveReauthProviders } = await import("./reauthProviders");
    await expect(
      resolveReauthProviders({ github: true, google: false }),
    ).resolves.toEqual(["github"]);
    expect(listAccounts).not.toHaveBeenCalled();
  });

  it("prefers linked providers when both are configured", async () => {
    listAccounts.mockResolvedValue({
      data: [{ providerId: "google" }],
    });
    const { resolveReauthProviders } = await import("./reauthProviders");
    await expect(
      resolveReauthProviders({ github: true, google: true }),
    ).resolves.toEqual(["google"]);
  });

  it("falls back to configured providers when the list fails", async () => {
    listAccounts.mockRejectedValue(new Error("offline"));
    const { resolveReauthProviders } = await import("./reauthProviders");
    await expect(
      resolveReauthProviders({ github: true, google: true }),
    ).resolves.toEqual(["github", "google"]);
  });
});

describe("startSocialSignIn", () => {
  beforeEach(() => {
    social.mockReset();
  });

  it("returns true only when the provider gives a redirect URL and no error", async () => {
    const { startSocialSignIn } = await import("./reauthProviders");

    social.mockResolvedValue({
      data: { redirect: true, url: "https://example.test" },
    });
    await expect(startSocialSignIn("github")).resolves.toBe(true);

    social.mockResolvedValue({ data: { redirect: true }, error: null });
    await expect(startSocialSignIn("github")).resolves.toBe(false);

    social.mockResolvedValue({
      data: { redirect: false, url: "https://example.test" },
      error: null,
    });
    await expect(startSocialSignIn("github")).resolves.toBe(false);

    social.mockResolvedValue({
      data: { redirect: true, url: "https://example.test" },
      error: { message: "denied" },
    });
    await expect(startSocialSignIn("github")).resolves.toBe(false);
  });
});
