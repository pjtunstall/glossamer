"use client";

import { useEffect, useMemo, useState } from "react";
import { findExactLabelMatch, matchesLanguageQuery } from "./match";
import {
  ANY_LANGUAGE,
  COMMON_LANGUAGE_CODES,
  isAnyLanguage,
  type LanguageOption,
} from "./types";

const MAX_EMPTY_RESULTS = 40;
const MAX_FILTERED_RESULTS = 200;

export function useLanguages(query: string) {
  const [languages, setLanguages] = useState<LanguageOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const response = await fetch("/api/languages");
        if (!response.ok) throw new Error("Could not load languages.");
        const data: unknown = await response.json();
        if (
          cancelled ||
          data === null ||
          typeof data !== "object" ||
          !Array.isArray((data as { languages?: unknown }).languages)
        ) {
          throw new Error("Unexpected languages response.");
        }
        setLanguages((data as { languages: LanguageOption[] }).languages);
        setLoadError(null);
      } catch {
        if (!cancelled) {
          setLoadError("Could not load the language list. Try again later.");
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  /** API languages plus the synthetic Any option (always first). */
  const allLanguages = useMemo(() => {
    if (!languages) return null;
    return [ANY_LANGUAGE, ...languages];
  }, [languages]);

  const commonCodes = useMemo(() => new Set<string>(COMMON_LANGUAGE_CODES), []);

  const matches = useMemo(() => {
    if (!allLanguages) {
      // Any is local; show it even before the API list arrives.
      const needle = query.trim();
      if (!needle) return [ANY_LANGUAGE];
      return matchesLanguageQuery(ANY_LANGUAGE, needle) ? [ANY_LANGUAGE] : [];
    }

    const needle = query.trim();
    if (!needle) {
      const byCode = new Map(
        allLanguages.map((language) => [language.code, language]),
      );
      const common = COMMON_LANGUAGE_CODES.map((code) => byCode.get(code)).filter(
        (language): language is LanguageOption => language !== undefined,
      );
      const rest = allLanguages
        .filter(
          (language) =>
            !isAnyLanguage(language.code) && !commonCodes.has(language.code),
        )
        .slice(0, Math.max(0, MAX_EMPTY_RESULTS - common.length - 1));
      return [ANY_LANGUAGE, ...common, ...rest];
    }

    // Full name typed or selected: show only that language (not "Greek" → Ancient Greek).
    const exactLabel = findExactLabelMatch(allLanguages, needle);
    if (exactLabel) return [exactLabel];

    return allLanguages
      .filter((language) => matchesLanguageQuery(language, needle))
      .slice(0, MAX_FILTERED_RESULTS);
  }, [allLanguages, query, commonCodes]);

  function findByCode(code: string): LanguageOption | null {
    if (isAnyLanguage(code)) return ANY_LANGUAGE;
    return languages?.find((language) => language.code === code) ?? null;
  }

  return { languages: allLanguages, matches, loadError, findByCode };
}
