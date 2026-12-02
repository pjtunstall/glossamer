"use client";

import { MAX_TITLE_CHARS } from "@/lib/config";
import { truncateTitle } from "@/lib/db/texts";
import { textLimitLabel } from "@/lib/formatSyncLimit";
import { useId, useMemo, type FormEvent } from "react";
import type { DraftModel } from "./useDraft";

type TextFormProps = {
  draft: DraftModel;
  isSignedIn: boolean;
  canCancel: boolean;
  editing: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
};

export function TextForm({
  draft,
  isSignedIn,
  canCancel,
  editing,
  onSubmit,
  onCancel,
}: TextFormProps) {
  const formTitleId = useId();
  const languageFieldId = useId();
  const limitLabel = useMemo(() => textLimitLabel(), []);

  return (
    <form
      className="text-form"
      aria-labelledby={formTitleId}
      onSubmit={onSubmit}
    >
      <h3 id={formTitleId} className="visually-hidden">
        {editing ? "Edit text" : "Add a text"}
      </h3>

      <div className="field">
        <label htmlFor="text-title">Title (optional)</label>
        <input
          id="text-title"
          name="title"
          type="text"
          autoComplete="off"
          maxLength={MAX_TITLE_CHARS}
          value={draft.draftTitle}
          onChange={(event) => {
            draft.setDraftTitle(truncateTitle(event.target.value));
            draft.setFormError(null);
          }}
          placeholder={
            draft.draftLanguageLabel
              ? `Untitled (${draft.draftLanguageLabel})`
              : "Untitled…"
          }
        />
      </div>

      <div className="field">
        <label htmlFor={languageFieldId}>Language</label>
        <input type="hidden" name="language" value={draft.draftLanguage} />
        <input
          id={languageFieldId}
          type="search"
          role="combobox"
          aria-expanded={true}
          aria-controls={draft.languageListId}
          aria-autocomplete="list"
          aria-activedescendant={
            draft.matches[draft.activeIndex]
              ? `${draft.languageListId}-option-${draft.activeIndex}`
              : undefined
          }
          aria-describedby="language-hint"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search by name or code…"
          value={draft.languageQuery}
          onChange={(event) => draft.setLanguageQuery(event.target.value)}
          onKeyDown={draft.handleLanguageKeyDown}
        />
        <p className="field__hint" id="language-hint">
          Type a name or code. Press Enter or click a result to choose it. A
          single match is only highlighted.
        </p>
      </div>

      <div className="field">
        <label htmlFor="text-content">Text</label>
        <textarea
          id="text-content"
          name="content"
          required
          value={draft.draftContent}
          onChange={(event) => {
            draft.setDraftContent(event.target.value);
            draft.setFormError(null);
          }}
          aria-invalid={draft.formError ? true : undefined}
          aria-describedby={
            draft.formError ? "storage-hint text-content-error" : "storage-hint"
          }
          placeholder="Paste a passage…"
        />
        <p className="field__hint" id="storage-hint">
          {!isSignedIn
            ? `Stored only in this browser (max ${limitLabel}). Browsers may clear storage after a period without visits. Use Export to keep a backup, or sign in.`
            : `Saved to your account (max ${limitLabel}).`}
        </p>
        {draft.formError ? (
          <p className="field__hint" id="text-content-error" role="alert">
            {draft.formError}
          </p>
        ) : null}
      </div>

      <div className="form-actions">
        <button type="submit" className="btn btn--primary">
          {editing ? "Save" : "Open text"}
        </button>
        {canCancel ? (
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
