"use client";

import { BrandMark } from "@/components/BrandMark";
import { useEffect, useId, useRef } from "react";

export type GuestDataCounts = {
  texts: number;
  lookups: number;
  contexts: number;
};

type SignInSyncDialogProps = {
  open: boolean;
  guestCounts: GuestDataCounts;
  /** Merge guest IndexedDB into the account. */
  onBring: () => void;
  /** Discard guest data and use the account as-is. */
  onDiscard: () => void;
  /** Esc / backdrop: cancel sign-in; leave guest data untouched. */
  onCancel: () => void;
};

/**
 * First sign-in only, when this browser still has guest data: bring it into
 * the new account or discard it. Esc cancels sign-in and keeps the guest data.
 * Signing in to an account that already exists does not open this dialog.
 */
export function SignInSyncDialog({
  open,
  guestCounts,
  onBring,
  onDiscard,
  onCancel,
}: SignInSyncDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  const titleId = useId();
  openRef.current = open;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="sync-dialog"
      aria-labelledby={titleId}
      closedby="closerequest"
      onClose={() => {
        const value = dialogRef.current?.returnValue ?? "";
        if (dialogRef.current) dialogRef.current.returnValue = "";
        if (!openRef.current) return;
        if (value === "bring") onBring();
        else if (value === "discard") onDiscard();
        else onCancel();
      }}
    >
      <h2 id={titleId} className="sync-dialog__title">
        Bring browser data into your account?
      </h2>
      <p className="sync-dialog__body">
        This browser has data from before you signed in ({guestCounts.texts}{" "}
        {guestCounts.texts === 1 ? "text" : "texts"}, {guestCounts.lookups}{" "}
        {guestCounts.lookups === 1 ? "lookup" : "lookups"},{" "}
        {guestCounts.contexts}{" "}
        {guestCounts.contexts === 1
          ? "context sentence"
          : "context sentences"}
        ). Add it to your account, or discard it and use only what’s already
        saved for this account.
      </p>
      <form method="dialog" className="sync-dialog__actions">
        <button
          type="submit"
          value="discard"
          className="btn btn--ghost"
          autoFocus
        >
          Discard browser data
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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  const titleId = useId();
  openRef.current = open;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="sync-dialog"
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
      <h2 id={titleId} className="sync-dialog__title">
        {title}
      </h2>
      <p className="sync-dialog__body">{body}</p>
      <form method="dialog" className="sync-dialog__actions">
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
  purpose: "close-account" | "clear-account";
  github: boolean;
  google: boolean;
  busy: boolean;
  onProvider: (provider: "github" | "google") => void;
  onCancel: () => void;
};

/**
 * Fresh-session gate for close account / clear data: confirm with a linked
 * OAuth provider without signing out first.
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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  const titleId = useId();
  openRef.current = open;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const action =
    purpose === "close-account" ? "Closing your account" : "Clearing account data";

  return (
    <dialog
      ref={dialogRef}
      className="sync-dialog sign-in-dialog"
      aria-labelledby={titleId}
      closedby="closerequest"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        if (!openRef.current) return;
        onCancel();
      }}
    >
      <h2 id={titleId} className="sync-dialog__title">
        Confirm it&apos;s you
      </h2>
      <div className="sign-in-dialog__copy">
        {busy ? (
          <BrandMark className="sign-in-dialog__mark brand__mark brand__mark--busy-reverse" />
        ) : null}
        <p className="sync-dialog__body">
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
