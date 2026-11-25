import { describe, expect, it } from "vitest";
import { withVerifyFullSsl } from "./ssl";

describe("withVerifyFullSsl", () => {
  it("pins verify-full over require, disable, and a missing mode", () => {
    expect(withVerifyFullSsl("postgres://u:p@db.example/glossamer?sslmode=require")).toContain(
      "sslmode=verify-full",
    );
    expect(withVerifyFullSsl("postgres://u:p@db.example/glossamer?sslmode=disable")).toContain(
      "sslmode=verify-full",
    );
    expect(withVerifyFullSsl("postgres://u:p@db.example/glossamer")).toContain(
      "sslmode=verify-full",
    );
    expect(withVerifyFullSsl("postgres://u:p@db.example/glossamer?sslmode=disable")).not.toContain(
      "sslmode=disable",
    );
  });
});
