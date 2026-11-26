"use client";

import {
  DEFAULT_READER_SHARE,
  clampReaderShare,
  readStoredReaderShare,
  writeStoredReaderShare,
} from "@/lib/panelSplit";
import { useLayoutEffect, useState } from "react";

/** Remembered compact-layout height share between reader and definitions. */
export function usePanelSplit() {
  const [readerShare, setReaderShareState] = useState(DEFAULT_READER_SHARE);

  useLayoutEffect(() => {
    setReaderShareState(readStoredReaderShare());
  }, []);

  function setReaderShare(share: number) {
    setReaderShareState(clampReaderShare(share));
  }

  function commitReaderShare(share: number) {
    const next = clampReaderShare(share);
    setReaderShareState(next);
    writeStoredReaderShare(next);
  }

  const readerFr = Math.round(readerShare * 100);
  const defsFr = 100 - readerFr;

  return {
    readerShare,
    readerFr,
    defsFr,
    setReaderShare,
    commitReaderShare,
  };
}

export type PanelSplitApi = ReturnType<typeof usePanelSplit>;
