"use client";

import { useState } from "react";

/** Panels that cover the reader or the definitions column. */
export function useChrome() {
  const [showInfo, setShowInfo] = useState(false);
  const [showLegal, setShowLegal] = useState(false);
  /** Compact layout only: definitions drawer open. Wide landscape always shows both panels. */
  const [defsOpen, setDefsOpen] = useState(false);
  /** Header search: show the word lookup form in the definitions panel. */
  const [showWordSearch, setShowWordSearch] = useState(false);

  const showOverlay = showInfo || showLegal;

  function openInfo() {
    setShowLegal(false);
    setShowInfo(true);
  }

  function closeInfo() {
    setShowInfo(false);
  }

  function openLegal() {
    setShowInfo(false);
    setShowLegal(true);
  }

  function closeLegal() {
    setShowLegal(false);
  }

  function closeReaderNotices() {
    setShowInfo(false);
    setShowLegal(false);
  }

  /** Search lives inside the definitions panel, so closing defs clears search too. */
  function closeDefs() {
    setDefsOpen(false);
    setShowWordSearch(false);
  }

  function toggleDefs() {
    setDefsOpen((open) => {
      if (open) {
        setShowWordSearch(false);
        return false;
      }
      return true;
    });
  }

  return {
    showInfo,
    showLegal,
    defsOpen,
    setDefsOpen,
    showWordSearch,
    setShowWordSearch,
    showOverlay,
    openInfo,
    closeInfo,
    openLegal,
    closeLegal,
    closeReaderNotices,
    closeDefs,
    toggleDefs,
  };
}

export type ChromeApi = ReturnType<typeof useChrome>;
