"use client";

import { COMPACT_LAYOUT_MQ } from "@/lib/panelSplit";
import { useLayoutEffect, useState } from "react";

/** Panels that cover the reader or the definitions column. */
export function useChrome() {
  const [showInfo, setShowInfo] = useState(false);
  const [showLegal, setShowLegal] = useState(false);
  /**
   * Compact layout only: definitions drawer open. Wide landscape always shows
   * both panels (CSS ignores this flag). Entering compact from wide opens the
   * drawer so the panel switches to the bottom stack instead of disappearing.
   * Initial load already in compact stays closed for reading space.
   */
  const [defsOpen, setDefsOpen] = useState(false);
  /** Header search: show the word lookup form in the definitions panel. */
  const [showWordSearch, setShowWordSearch] = useState(false);

  useLayoutEffect(() => {
    const mq = window.matchMedia(COMPACT_LAYOUT_MQ);
    let wasCompact = mq.matches;
    function onChange() {
      const nowCompact = mq.matches;
      if (nowCompact && !wasCompact) {
        setDefsOpen(true);
      }
      wasCompact = nowCompact;
    }
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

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
