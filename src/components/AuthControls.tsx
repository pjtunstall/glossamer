"use client";

import { signIn, signOut, useSession } from "@/lib/auth-client";
import { useState } from "react";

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

  const anyProvider = githubConfigured || googleConfigured;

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

  return (
    <div className="auth-controls">
      {githubConfigured ? (
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy}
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
          className="btn btn--ghost"
          disabled={busy}
          onClick={() => {
            void handleSignIn("google");
          }}
        >
          Log in with Google
        </button>
      ) : null}
      {error ? (
        <p className="field__hint" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
