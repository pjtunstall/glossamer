"use client";

import { BrandMark } from "@/components/BrandMark";
import type { PendingRecentAction } from "@/lib/pendingRecentAction";
import {
  useCallback,
  useEffect,
  useId,
  useInsertionEffect,
  useRef,
} from "react";

/**
 * Opens a native modal when `open` is true and closes it when `open` is false.
 * The callback ref covers a dialog that mounts after the first render, such as
 * the sign-in dialog, which is portalled only after the header has mounted.
 * `openRef` is updated before that close, so a parent that sets `open` to
 * false does not look like a user dismiss.
 */
export function useModalDialog(open: boolean) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const openRef = useRef(open);

  useInsertionEffect(() => {
    openRef.current = open;
  }, [open]);

  const setDialog = useCallback((node: HTMLDialogElement | null) => {
    dialogRef.current = node;
    if (!node) return;
    if (openRef.current && !node.open) node.showModal();
    if (!openRef.current && node.open) node.close();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return { setDialog, dialogRef, openRef };
}

export type GuestDataCounts = {
  texts: number;
  lookups: number;
  contexts: number;
};

type SignInSyncDialogProps = {
  open: boolean;
  guestCounts: GuestDataCounts;
  /** Merge guest IndexedDB into the account, then clear the guest rows. */
  onBring: () => void;
  /** Stay signed in and leave the guest rows in this browser. */
  onLeave: () => void;
};

/**
 * First sign-in only, when this browser still has guest data: bring it into
 * the new account, or leave it in the browser. Esc leaves it and stays signed
 * in. Signing in to an account that already exists does not open this dialog.
 */
export function SignInSyncDialog({
  open,
  guestCounts,
  onBring,
  onLeave,
}: SignInSyncDialogProps) {
  const { setDialog, dialogRef, openRef } = useModalDialog(open);
  const titleId = useId();

  return (
    <dialog
      ref={setDialog}
      className="app-dialog"
      aria-labelledby={titleId}
      closedby="closerequest"
      onClose={() => {
        const value = dialogRef.current?.returnValue ?? "";
        if (dialogRef.current) dialogRef.current.returnValue = "";
        if (!openRef.current) return;
        if (value === "bring") onBring();
        else onLeave();
      }}
    >
      <h2 id={titleId} className="app-dialog__title">
        Bring browser data into your account?
      </h2>
      <p className="app-dialog__body">
        This browser has data from before you signed in ({guestCounts.texts}{" "}
        {guestCounts.texts === 1 ? "text" : "texts"}, {guestCounts.lookups}{" "}
        {guestCounts.lookups === 1 ? "lookup" : "lookups"},{" "}
        {guestCounts.contexts}{" "}
        {guestCounts.contexts === 1
          ? "context sentence"
          : "context sentences"}
        ). Add it to your account, or leave it in this browser. Signing out
        returns to it.
      </p>
      <form method="dialog" className="app-dialog__actions">
        <button
          type="submit"
          value="leave"
          className="btn btn--ghost"
          autoFocus
        >
          Leave in browser
        </button>
        <button type="submit" value="bring" className="btn btn--primary">
          Bring into account
        </button>
      </form>
    </dialog>
  );
}

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Confirm / cancel modal for destructive menu actions.
 * Esc and backdrop dismiss always cancel (same as the Cancel button).
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { setDialog, dialogRef, openRef } = useModalDialog(open);
  const titleId = useId();

  return (
    <dialog
      ref={setDialog}
      className="app-dialog"
      aria-labelledby={titleId}
      closedby="closerequest"
      onClose={() => {
        const value = dialogRef.current?.returnValue ?? "";
        if (dialogRef.current) dialogRef.current.returnValue = "";
        if (!openRef.current) return;
        if (value === "confirm") onConfirm();
        else onCancel();
      }}
    >
      <h2 id={titleId} className="app-dialog__title">
        {title}
      </h2>
      <p className="app-dialog__body">{body}</p>
      <form method="dialog" className="app-dialog__actions">
        <button
          type="submit"
          value="cancel"
          className="btn btn--ghost"
          autoFocus
        >
          {cancelLabel}
        </button>
        <button
          type="submit"
          value="confirm"
          className={danger ? "btn btn--danger" : "btn btn--primary"}
        >
          {confirmLabel}
        </button>
      </form>
    </dialog>
  );
}

type ReauthDialogProps = {
  open: boolean;
  purpose: PendingRecentAction;
  github: boolean;
  google: boolean;
  busy: boolean;
  onProvider: (provider: "github" | "google") => void;
  onCancel: () => void;
};

/**
 * Recent-session gate: confirm with a linked OAuth provider
 * without signing out first.
 */
export function ReauthDialog({
  open,
  purpose,
  github,
  google,
  busy,
  onProvider,
  onCancel,
}: ReauthDialogProps) {
  const { setDialog, dialogRef, openRef } = useModalDialog(open);
  const titleId = useId();

  const action =
    purpose === "close-account"
      ? "Closing your account"
      : purpose === "clear-account"
        ? "Clearing account data"
        : purpose === "export"
          ? "Exporting your data"
          : "Importing this file";

  return (
    <dialog
      ref={setDialog}
      className="app-dialog sign-in-dialog"
      aria-labelledby={titleId}
      closedby="closerequest"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        if (!openRef.current) return;
        onCancel();
      }}
    >
      <h2 id={titleId} className="app-dialog__title">
        Confirm it&apos;s you
      </h2>
      <div className="sign-in-dialog__copy">
        {busy ? (
          <BrandMark className="sign-in-dialog__mark brand__mark brand__mark--busy-reverse" />
        ) : null}
        <p className="app-dialog__body">
          {action} needs a recent sign-in. Confirm with your provider to continue.
        </p>
      </div>
      <div className="sign-in-dialog__actions">
        {github ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            autoFocus
            onClick={() => onProvider("github")}
          >
            Continue with GitHub
          </button>
        ) : null}
        {google ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            autoFocus={!github}
            onClick={() => onProvider("google")}
          >
            Continue with Google
          </button>
        ) : null}
        <form method="dialog">
          <button
            type="submit"
            value="cancel"
            className="btn btn--ghost"
            disabled={busy}
          >
            Cancel
          </button>
        </form>
      </div>
    </dialog>
  );
}
