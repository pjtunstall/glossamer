import { describe, expect, it } from "vitest";
import { assertProductionAuthUrl } from "./authUrl";

describe("assertProductionAuthUrl", () => {
  it("allows localhost outside production and requires https in production", () => {
    expect(() =>
      assertProductionAuthUrl({
        NODE_ENV: "development",
        BETTER_AUTH_URL: "http://localhost:3000",
      }),
    ).not.toThrow();
    expect(() =>
      assertProductionAuthUrl({
        NODE_ENV: "test",
        BETTER_AUTH_URL: "http://localhost:3000",
      }),
    ).not.toThrow();
    expect(() =>
      assertProductionAuthUrl({
        NODE_ENV: "production",
        BETTER_AUTH_URL: "https://glossamer.example",
      }),
    ).not.toThrow();
    expect(() =>
      assertProductionAuthUrl({
        NODE_ENV: "production",
        BETTER_AUTH_URL: "http://glossamer.example",
      }),
    ).toThrow(/https:\/\//);
    expect(() =>
      assertProductionAuthUrl({ NODE_ENV: "production" }),
    ).toThrow(/https:\/\//);
  });
});
