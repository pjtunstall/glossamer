"use client";

import { COMPACT_LAYOUT_MQ } from "@/lib/panelSplit";
import { INFO_HREF, LEGAL_HREF, parseReaderPath } from "@/lib/readerPath";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Panels that cover the reader or the definitions column. */
export function useChrome(passageHrefRef: RefObject<string>) {
  const pathname = usePathname();
  const router = useRouter();
  const route = parseReaderPath(pathname);
  const showInfo = route.kind === "info";
  const showLegal = route.kind === "legal";
  /** True after this tab pushed About or the legal notice. */
  const noticeFromAppRef = useRef(false);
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

  useEffect(() => {
    router.prefetch(INFO_HREF);
    router.prefetch(LEGAL_HREF);
  }, [router]);

  useEffect(() => {
    function onPop() {
      noticeFromAppRef.current = false;
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const showOverlay = showInfo || showLegal;

  function closeNotice() {
    const href = passageHrefRef.current;
    if (noticeFromAppRef.current) {
      noticeFromAppRef.current = false;
      router.back();
      return;
    }
    if (href !== pathname) router.replace(href, { scroll: false });
  }

  function openNotice(href: typeof INFO_HREF | typeof LEGAL_HREF, open: boolean) {
    if (open) {
      closeNotice();
      return;
    }
    noticeFromAppRef.current = true;
    router.push(href, { scroll: false });
  }

  function openInfo() {
    openNotice(INFO_HREF, showInfo);
  }

  function closeInfo() {
    closeNotice();
  }

  function openLegal() {
    openNotice(LEGAL_HREF, showLegal);
  }

  function closeLegal() {
    closeNotice();
  }

  function closeReaderNotices() {
    if (!showInfo && !showLegal) return;
    noticeFromAppRef.current = false;
    const href = passageHrefRef.current;
    if (href !== pathname) router.replace(href, { scroll: false });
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
