"use client";

import { ConfirmDialog, SignInSyncDialog } from "@/components/SyncDialogs";
import { SESSION_FRESH_AGE_SECONDS } from "@/lib/config";
import type { AccountModel } from "./useAccount";
import type { LibraryModel } from "./useLibrary";

type AccountDialogsProps = {
  library: LibraryModel;
  account: AccountModel;
};

export function AccountDialogs({ library, account }: AccountDialogsProps) {
  const activeText = library.activeText;

  return (
    <>
      {library.signInGuestCounts ? (
        <SignInSyncDialog
          open={library.showSignInSyncPrompt}
          guestCounts={library.signInGuestCounts}
          onBring={() => {
            void account.handleSignInBringGuest();
          }}
          onDiscard={() => {
            void account.handleSignInDiscardGuest();
          }}
          onCancel={() => {
            void account.handleSignInCancelGuest();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={account.showImportPrompt}
        title="Replace account data?"
        body="This replaces the texts, lookup history, and context sentences in your account with this file. Anything in the account that is not in the file is deleted. Preferences in the file are saved too. If the file is over a size limit, nothing is imported and the passages already stored stay."
        confirmLabel="Replace account"
        danger
        onConfirm={() => {
          void account.confirmImportReplace();
        }}
        onCancel={account.cancelImport}
      />
      <ConfirmDialog
        open={account.showClearBrowserPrompt}
        title="Clear browser data?"
        body="This permanently removes texts, lookup history, and context sentences stored in this browser. Language and highlighting return to the defaults. Export first if you want a backup."
        confirmLabel="Clear browser data"
        danger
        onConfirm={() => {
          void account.confirmClearBrowser();
        }}
        onCancel={() => account.setShowClearBrowserPrompt(false)}
      />
      <ConfirmDialog
        open={account.showClearAccountPrompt}
        title="Clear account data?"
        body={`This removes texts, lookup history, and context sentences from your account and from this browser. Other signed-in devices remove their synced copies the next time they sync. It only works within ${SESSION_FRESH_AGE_SECONDS / 60} minutes of signing in; if it fails, sign in again and retry. Language and highlighting return to the defaults and are not uploaded again until you change them. Your sign-in stays open.`}
        confirmLabel="Clear account data"
        danger
        onConfirm={() => {
          void account.confirmClearAccountData();
        }}
        onCancel={() => account.setShowClearAccountPrompt(false)}
      />
      <ConfirmDialog
        open={account.showCloseAccountPrompt}
        title="Close account?"
        body="This permanently deletes your Glossamer account and personal data on the server, and clears account data in this browser. Language and highlighting return to the defaults. You can sign in again later with the same provider, but it will be a new empty account."
        confirmLabel="Close account"
        danger
        onConfirm={() => {
          void account.confirmCloseAccount();
        }}
        onCancel={() => account.setShowCloseAccountPrompt(false)}
      />
      <ConfirmDialog
        open={library.showRemoveTextPrompt}
        title="Remove this text?"
        body={
          activeText
            ? `“${activeText.title}” will be removed from this browser${library.isSignedIn ? " and your account" : ""}. Lookup history and context sentences for this language stay, including ones from other texts.`
            : "This text will be removed."
        }
        confirmLabel="Remove text"
        danger
        onConfirm={() => {
          void library.confirmRemoveActiveText();
        }}
        onCancel={() => library.setShowRemoveTextPrompt(false)}
      />
    </>
  );
}
