"use client";

import type { GuestDataCounts } from "@/lib/db/mergeGuest";
import { useEffect, useId, useRef } from "react";

type SignInSyncDialogProps = {
  open: boolean;
  guestCounts: GuestDataCounts;
  /** Merge guest IndexedDB into the account, then sync. */
  onBring: () => void;
  /** Discard guest data and sync the account as-is. */
  onDiscard: () => void;
  /** Esc / backdrop: cancel sign-in; leave guest data untouched. */
  onCancel: () => void;
};

/**
 * On sign-in when this browser still has guest data: bring it into the
 * account or discard it. Esc cancels sign-in and keeps the guest data.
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
