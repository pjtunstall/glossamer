/** @vitest-environment happy-dom */

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConfirmDialog,
  ReauthDialog,
  SignInSyncDialog,
} from "./SyncDialogs";

afterEach(() => {
  cleanup();
});

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector("dialog");
  if (!(dialog instanceof HTMLDialogElement)) {
    throw new Error("expected a dialog");
  }
  return dialog;
}

describe("ConfirmDialog", () => {
  const props = {
    title: "Remove this text?",
    body: "The text will be removed.",
    confirmLabel: "Remove text",
  };

  it("opens as a modal when open is true", () => {
    render(
      <ConfirmDialog
        {...props}
        open
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );

    expect(openDialog().open).toBe(true);
    expect(screen.getByRole("heading", { name: "Remove this text?" })).toBeTruthy();
  });

  it("stays closed when open is false", () => {
    render(
      <ConfirmDialog
        {...props}
        open={false}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );

    expect(openDialog().open).toBe(false);
  });

  it("calls onConfirm when Confirm is chosen", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        {...props}
        open
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Remove text" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(openDialog().open).toBe(false);
  });

  it("calls onCancel when Cancel is chosen", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        {...props}
        open
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(openDialog().open).toBe(false);
  });

  it("calls onCancel when the dialog is dismissed", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        {...props}
        open
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    openDialog().close();

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not call onCancel when the parent sets open to false", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <ConfirmDialog
        {...props}
        open
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    rerender(
      <ConfirmDialog
        {...props}
        open={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(openDialog().open).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("SignInSyncDialog", () => {
  const guestCounts = { texts: 1, lookups: 2, contexts: 3 };

  it("opens as a modal when open is true", () => {
    render(
      <SignInSyncDialog
        open
        guestCounts={guestCounts}
        onBring={() => undefined}
        onLeave={() => undefined}
      />,
    );

    expect(openDialog().open).toBe(true);
    expect(
      screen.getByRole("heading", {
        name: "Bring browser data into your account?",
      }),
    ).toBeTruthy();
  });

  it("calls onBring when Bring is chosen", async () => {
    const user = userEvent.setup();
    const onBring = vi.fn();
    const onLeave = vi.fn();
    render(
      <SignInSyncDialog
        open
        guestCounts={guestCounts}
        onBring={onBring}
        onLeave={onLeave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Bring into account" }));

    expect(onBring).toHaveBeenCalledTimes(1);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it("calls onLeave when Leave is chosen", async () => {
    const user = userEvent.setup();
    const onBring = vi.fn();
    const onLeave = vi.fn();
    render(
      <SignInSyncDialog
        open
        guestCounts={guestCounts}
        onBring={onBring}
        onLeave={onLeave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Leave in browser" }));

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onBring).not.toHaveBeenCalled();
  });

  it("calls onLeave when the dialog is dismissed", () => {
    const onBring = vi.fn();
    const onLeave = vi.fn();
    render(
      <SignInSyncDialog
        open
        guestCounts={guestCounts}
        onBring={onBring}
        onLeave={onLeave}
      />,
    );

    openDialog().close();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onBring).not.toHaveBeenCalled();
  });

  it("does not call onLeave when the parent sets open to false", () => {
    const onBring = vi.fn();
    const onLeave = vi.fn();
    const { rerender } = render(
      <SignInSyncDialog
        open
        guestCounts={guestCounts}
        onBring={onBring}
        onLeave={onLeave}
      />,
    );

    rerender(
      <SignInSyncDialog
        open={false}
        guestCounts={guestCounts}
        onBring={onBring}
        onLeave={onLeave}
      />,
    );

    expect(openDialog().open).toBe(false);
    expect(onLeave).not.toHaveBeenCalled();
    expect(onBring).not.toHaveBeenCalled();
  });
});

describe("ReauthDialog", () => {
  it("calls onProvider for each shown provider", async () => {
    const user = userEvent.setup();
    const onProvider = vi.fn();
    render(
      <ReauthDialog
        open
        purpose="export"
        github
        google
        busy={false}
        onProvider={onProvider}
        onCancel={() => undefined}
      />,
    );

    expect(openDialog().open).toBe(true);
    await user.click(screen.getByRole("button", { name: "Continue with GitHub" }));
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));

    expect(onProvider).toHaveBeenNthCalledWith(1, "github");
    expect(onProvider).toHaveBeenNthCalledWith(2, "google");
  });

  it("hides a provider that is not linked", () => {
    render(
      <ReauthDialog
        open
        purpose="import"
        github={false}
        google
        busy={false}
        onProvider={() => undefined}
        onCancel={() => undefined}
      />,
    );

    expect(screen.queryByRole("button", { name: "Continue with GitHub" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
  });

  it("calls onCancel when Cancel is chosen", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <ReauthDialog
        open
        purpose="close-account"
        github
        google={false}
        busy={false}
        onProvider={() => undefined}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(openDialog().open).toBe(false);
  });

  it("calls onCancel when the dialog is dismissed", () => {
    const onCancel = vi.fn();
    render(
      <ReauthDialog
        open
        purpose="clear-account"
        github
        google={false}
        busy={false}
        onProvider={() => undefined}
        onCancel={onCancel}
      />,
    );

    openDialog().close();

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("does not call onCancel when the parent sets open to false", () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <ReauthDialog
        open
        purpose="export"
        github
        google={false}
        busy={false}
        onProvider={() => undefined}
        onCancel={onCancel}
      />,
    );

    rerender(
      <ReauthDialog
        open={false}
        purpose="export"
        github
        google={false}
        busy={false}
        onProvider={() => undefined}
        onCancel={onCancel}
      />,
    );

    expect(openDialog().open).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();
  });
});
