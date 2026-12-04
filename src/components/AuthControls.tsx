"use client";

import { AnimatedEllipsis } from "@/components/AnimatedEllipsis";
import { BrandMark } from "@/components/BrandMark";
import { accountAvatarUrl } from "@/lib/accountAvatar";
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
  openSignIn: () => void;
};

type AuthControlsProps = {
  githubConfigured: boolean;
  googleConfigured: boolean;
  /** If set, Sign out asks the parent first (e.g. clear-data prompt). */
  onSignOutRequest?: () => void;
  /** Sign out is already flushing or tearing down. */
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
  const avatar = accountAvatarUrl(session?.user.image);
  const [brokenAvatar, setBrokenAvatar] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const signInOpenRef = useRef(signInOpen);
  const titleId = useId();
  signInOpenRef.current = signInOpen;

  const anyProvider = githubConfigured || googleConfigured;

  useImperativeHandle(ref, () => ({
    openSignIn: () => {
      if (!anyProvider || session?.user) return;
      setSignInOpen(true);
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
    if (signInOpen && !dialog.open) dialog.showModal();
    if (!signInOpen && dialog.open) dialog.close();
  }, [signInOpen, mounted]);

  function failSignIn() {
    setError("Could not start sign-in. Try again?");
    setBusy(false);
  }

  async function handleSignIn(provider: "github" | "google") {
    setError(null);
    setBusy(true);
    try {
      const result = await signIn.social({ provider, callbackURL: "/" });
      // A redirect leaves this page, so the mark keeps spinning until then.
      // An error result does not throw, and neither does a body with no redirect.
      if (!result.data?.redirect || !result.data.url || result.error)
        failSignIn();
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

  const signInDialog =
    mounted &&
    !session?.user &&
    anyProvider &&
    createPortal(
      <dialog
        ref={dialogRef}
        className="sync-dialog sign-in-dialog"
        aria-labelledby={titleId}
        closedby="closerequest"
        onClose={() => {
          if (dialogRef.current) dialogRef.current.returnValue = "";
          if (!signInOpenRef.current) return;
          setSignInOpen(false);
          setBusy(false);
          setError(null);
        }}
      >
        <h2 id={titleId} className="sync-dialog__title">
          Sign in
        </h2>
        <div className="sign-in-dialog__copy">
          {busy ? (
            <BrandMark className="sign-in-dialog__mark brand__mark brand__mark--busy-reverse" />
          ) : null}
          <p className="sync-dialog__body">
            When you sign in for the first time to a new account, you'll have
            the option to add data you already saved in this browser or leave it
            here for when you sign out. Signing in to an existing account,
            always leaves unsigned-in data in the browser for when you sign out.
          </p>
        </div>
        <div className="sign-in-dialog__actions">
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
              Sign in with GitHub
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
              Sign in with Google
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
          <AnimatedEllipsis text="…" />
        </button>
        {signInDialog}
      </div>
    );
  }

  if (session?.user) {
    const accountLabel = session.user.name || session.user.email;
    return (
      <div className="auth-controls">
        {avatar && brokenAvatar !== avatar ? (
          <>
            <span
              className="header-gap header-gap--avatar-before"
              aria-hidden="true"
            />
            {/* eslint-disable-next-line @next/next/no-img-element -- provider URL, not the image optimizer */}
            <img
              className="auth-controls__avatar"
              src={avatar}
              alt={accountLabel}
              title={session.user.email}
              width={28}
              height={28}
              referrerPolicy="no-referrer"
              onError={() => setBrokenAvatar(avatar)}
            />
            <span
              className="header-gap header-gap--avatar-after"
              aria-hidden="true"
            />
          </>
        ) : (
          <>
            <span className="auth-controls__name" title={session.user.email}>
              {accountLabel}
            </span>
            <span className="header-gap" aria-hidden="true" />
          </>
        )}
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy || signOutPending}
          onClick={() => {
            if (onSignOutRequest) onSignOutRequest();
            else void handleSignOut();
          }}
        >
          Sign out
        </button>
        {error ? (
          <>
            <span className="header-gap" aria-hidden="true" />
            <p className="field__hint" role="alert">
              {error}
            </p>
          </>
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
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="auth-controls">
      <button
        type="button"
        className="btn btn--ghost"
        disabled={busy && signInOpen}
        onClick={() => setSignInOpen(true)}
      >
        Sign in
      </button>
      {signInDialog}
    </div>
  );
}
