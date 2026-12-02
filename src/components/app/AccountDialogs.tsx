"use client";

import {
  ConfirmDialog,
  ReauthDialog,
  SignInSyncDialog,
} from "@/components/SyncDialogs";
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
        body="This permanently removes texts, lookup history, and context sentences stored in this browser. Language, highlighting, and palette return to the defaults. Export first if you want a backup."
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
        body="This removes all texts, lookup history, and context sentences from your account, and returns preferences to their defaults. Your sign-in stays open."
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
        body="This permanently deletes your Glossamer account and all data saved in it."
        confirmLabel="Close account"
        danger
        onConfirm={() => {
          void account.confirmCloseAccount();
        }}
        onCancel={() => account.setShowCloseAccountPrompt(false)}
      />
      <ReauthDialog
        open={account.showReauthPrompt}
        purpose={account.reauthPurpose}
        github={account.reauthProviders.includes("github")}
        google={account.reauthProviders.includes("google")}
        busy={account.accountBusy}
        onProvider={(provider) => {
          void account.confirmReauthProvider(provider);
        }}
        onCancel={account.cancelReauth}
      />
      <ConfirmDialog
        open={library.showRemoveTextPrompt}
        title="Remove this text?"
        body={
          activeText
            ? `“${activeText.title}” will be removed from ${library.isSignedIn ? "your account" : "this browser"}. Lookup history and context sentences for this language stay, including ones from other texts.`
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
