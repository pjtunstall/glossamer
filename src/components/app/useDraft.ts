"use client";

import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
  type LanguageOption,
} from "@/lib/languages/types";
import { useLanguages } from "@/lib/languages/useLanguages";
import { editPreferences, type LocalPreferences } from "@/lib/preferences";
import { useId, useState, type KeyboardEvent } from "react";
import { languageFromEnter } from "./languageFromEnter";

type UseDraftOptions = {
  initialPrefs: LocalPreferences;
  onLanguageCommitted: () => void;
};

export function useDraft({ initialPrefs, onLanguageCommitted }: UseDraftOptions) {
  const languageListId = useId();
  const [draftTitle, setDraftTitle] = useState("");
  const [draftLanguage, setDraftLanguage] = useState(initialPrefs.language);
  const [draftLanguageLabel, setDraftLanguageLabel] = useState(
    initialPrefs.languageLabel ||
      (initialPrefs.language === ANY_LANGUAGE_CODE
        ? ANY_LANGUAGE_LABEL
        : initialPrefs.language),
  );
  const [draftContent, setDraftContent] = useState("");
  const [languageQuery, setLanguageQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [indexedQuery, setIndexedQuery] = useState(languageQuery);
  const [formError, setFormError] = useState<string | null>(null);

  const { languages, matches, loadError, findByCode } =
    useLanguages(languageQuery);
  if (languageQuery !== indexedQuery) {
    setIndexedQuery(languageQuery);
    setActiveIndex(0);
  }
  const selected = findByCode(draftLanguage);
  const shownLanguageLabel = selected?.label ?? draftLanguageLabel;

  function applyLanguage(prefs: LocalPreferences, replaceDraft: boolean) {
    if (!replaceDraft) return;
    setDraftLanguage(prefs.language);
    setDraftLanguageLabel(prefs.languageLabel || prefs.language);
  }

  function chooseLanguage(language: LanguageOption) {
    setDraftLanguage(language.code);
    setDraftLanguageLabel(language.label);
    setLanguageQuery(language.label);
    editPreferences({
      language: language.code,
      languageLabel: language.label,
    });
    onLanguageCommitted();
  }

  function handleLanguageKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setLanguageQuery("");
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const language = languageFromEnter(
        languages,
        matches,
        activeIndex,
        languageQuery,
      );
      if (language) chooseLanguage(language);
      return;
    }

    if (matches.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % matches.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + matches.length) % matches.length);
    }
  }

  function resetDraft() {
    setDraftTitle("");
    setDraftContent("");
    setLanguageQuery("");
    setFormError(null);
  }

  function beginEdit(text: {
    title: string;
    language: string;
    languageLabel: string;
    content: string;
  }) {
    setDraftTitle(text.title);
    setDraftLanguage(text.language);
    setDraftLanguageLabel(text.languageLabel);
    setDraftContent(text.content);
    setLanguageQuery(text.languageLabel);
    setFormError(null);
  }

  return {
    draftTitle,
    setDraftTitle,
    draftLanguage,
    draftLanguageLabel: shownLanguageLabel,
    draftContent,
    setDraftContent,
    languageQuery,
    setLanguageQuery,
    activeIndex,
    setActiveIndex,
    formError,
    setFormError,
    languageListId,
    languages,
    matches,
    loadError,
    selected,
    chooseLanguage,
    handleLanguageKeyDown,
    resetDraft,
    beginEdit,
    applyLanguage,
  };
}

export type DraftModel = ReturnType<typeof useDraft>;
