"use client";

import { signIn, signOut, useSession } from "@/lib/auth-client";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { createPortal } from "react-dom";

export type AuthControlsHandle = {
  openLogin: () => void;
};

type AuthControlsProps = {
  githubConfigured: boolean;
  googleConfigured: boolean;
  /** If set, Log out asks the parent first (e.g. clear-data prompt). */
  onSignOutRequest?: () => void;
  /** Log out is already flushing or tearing down. */
  signOutPending?: boolean;
  /** The provider request, or a direct sign-out, is in flight. */
  onBusyChange?: (busy: boolean) => void;
  ref?: Ref<AuthControlsHandle>;
};

export function AuthControls({
  githubConfigured,
  googleConfigured,
  onSignOutRequest,
  signOutPending = false,
  onBusyChange,
  ref,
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

  useImperativeHandle(ref, () => ({
    openLogin: () => {
      if (!anyProvider || session?.user) return;
      setLoginOpen(true);
    },
  }));

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (loginOpen && !dialog.open) dialog.showModal();
    if (!loginOpen && dialog.open) dialog.close();
  }, [loginOpen, mounted]);

  function failSignIn() {
    setError("Could not start sign-in. Try again.");
    setBusy(false);
  }

  async function handleSignIn(provider: "github" | "google") {
    setError(null);
    setBusy(true);
    try {
      const result = await signIn.social({ provider, callbackURL: "/" });
      // A redirect leaves this page, so the mark keeps spinning until then.
      // An error result does not throw, and neither does a body with no redirect.
      if (!result.data?.redirect || !result.data.url || result.error) failSignIn();
    } catch {
      failSignIn();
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

  const loginDialog =
    mounted &&
    !session?.user &&
    anyProvider &&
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

  if (isPending) {
    return (
      <div className="auth-controls">
        <button type="button" className="btn btn--ghost" disabled>
          …
        </button>
        {loginDialog}
      </div>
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
          disabled={busy || signOutPending}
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
      <div className="auth-controls">
        <button
          type="button"
          className="btn btn--ghost"
          disabled
          title="Add GitHub or Google OAuth credentials to .env.local"
        >
          Log in
        </button>
      </div>
    );
  }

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
