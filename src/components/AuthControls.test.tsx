/** @vitest-environment happy-dom */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: null, isPending: false }),
  signIn: { social: vi.fn() },
  signOut: vi.fn(),
}));

import { AuthControls } from "./AuthControls";

afterEach(() => {
  cleanup();
});

function signInDialog(): HTMLDialogElement | null {
  const dialog = document.querySelector("dialog");
  return dialog instanceof HTMLDialogElement ? dialog : null;
}

describe("AuthControls sign-in dialog", () => {
  it("opens the sign-in dialog from the Sign in button", async () => {
    const user = userEvent.setup();
    render(<AuthControls githubConfigured googleConfigured={false} />);

    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(signInDialog()?.open).toBe(true);
    });
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" }),
    ).toBeTruthy();
  });

  it("closes the sign-in dialog when Cancel is chosen", async () => {
    const user = userEvent.setup();
    render(<AuthControls githubConfigured googleConfigured={false} />);

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(signInDialog()?.open).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(signInDialog()?.open).toBe(false);
    });
  });

  it("closes the sign-in dialog when it is dismissed", async () => {
    const user = userEvent.setup();
    render(<AuthControls githubConfigured googleConfigured={false} />);

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(signInDialog()?.open).toBe(true);
    });

    signInDialog()?.close();

    await waitFor(() => {
      expect(signInDialog()?.open).toBe(false);
    });
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});
