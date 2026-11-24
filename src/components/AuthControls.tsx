"use client";

import { signIn, signOut, useSession } from "@/lib/auth-client";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

type AuthControlsProps = {
  githubConfigured: boolean;
  googleConfigured: boolean;
  /** If set, Log out asks the parent first (e.g. clear-data prompt). */
  onSignOutRequest?: () => void;
};

export function AuthControls({
  githubConfigured,
  googleConfigured,
  onSignOutRequest,
}: AuthControlsProps) {
  const { data: session, isPending } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const loginOpenRef = useRef(loginOpen);
  const titleId = useId();
  loginOpenRef.current = loginOpen;

  const anyProvider = githubConfigured || googleConfigured;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (loginOpen && !dialog.open) dialog.showModal();
    if (!loginOpen && dialog.open) dialog.close();
  }, [loginOpen, mounted]);

  async function handleSignIn(provider: "github" | "google") {
    setError(null);
    setBusy(true);
    try {
      await signIn.social({ provider, callbackURL: "/" });
    } catch {
      setError("Could not start sign-in. Try again.");
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setError(null);
    setBusy(true);
    try {
      await signOut();
    } catch {
      setError("Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  if (isPending) {
    return (
      <button type="button" className="btn btn--ghost" disabled>
        …
      </button>
    );
  }

  if (session?.user) {
    return (
      <div className="auth-controls">
        <span className="auth-controls__name" title={session.user.email}>
          {session.user.name || session.user.email}
        </span>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy}
          onClick={() => {
            if (onSignOutRequest) onSignOutRequest();
            else void handleSignOut();
          }}
        >
          Log out
        </button>
        {error ? (
          <p className="field__hint" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (!anyProvider) {
    return (
      <button
        type="button"
        className="btn btn--ghost"
        disabled
        title="Add GitHub or Google OAuth credentials to .env.local"
      >
        Log in
      </button>
    );
  }

  const loginDialog =
    mounted &&
    createPortal(
      <dialog
        ref={dialogRef}
        className="sync-dialog login-dialog"
        aria-labelledby={titleId}
        closedby="closerequest"
        onClose={() => {
          if (dialogRef.current) dialogRef.current.returnValue = "";
          if (!loginOpenRef.current) return;
          setLoginOpen(false);
          setBusy(false);
          setError(null);
        }}
      >
        <h2 id={titleId} className="sync-dialog__title">
          Log in
        </h2>
        <p className="sync-dialog__body">
          Logging in starts saving your data (texts, lookup history, and context
          sentences) to your account. You can choose whether to sync data from
          before you log in with your account.
        </p>
        <div className="login-dialog__actions">
          {githubConfigured ? (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              autoFocus
              onClick={() => {
                void handleSignIn("github");
              }}
            >
              Log in with GitHub
            </button>
          ) : null}
          {googleConfigured ? (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              autoFocus={!githubConfigured}
              onClick={() => {
                void handleSignIn("google");
              }}
            >
              Log in with Google
            </button>
          ) : null}
          <form method="dialog">
            <button type="submit" value="cancel" className="btn btn--ghost">
              Cancel
            </button>
          </form>
        </div>
        {error ? (
          <p className="field__hint" role="alert">
            {error}
          </p>
        ) : null}
      </dialog>,
      document.body,
    );

  return (
    <div className="auth-controls">
      <button
        type="button"
        className="btn btn--ghost"
        disabled={busy && loginOpen}
        onClick={() => setLoginOpen(true)}
      >
        Log in
      </button>
      {loginDialog}
    </div>
  );
}
