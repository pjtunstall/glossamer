"use client";

import {
  DEFAULT_COMPACT_READER_SHARE,
  DEFAULT_WIDE_DEFS_SHARE,
  clampDefsShare,
  clampReaderShare,
  readStoredDefsShare,
  readStoredReaderShare,
  writeStoredDefsShare,
  writeStoredReaderShare,
} from "@/lib/panelSplit";
import { useLayoutEffect, useState } from "react";

/** Remembered panel shares for compact (height) and wide (width) layouts. */
export function usePanelSplit(formOpen: boolean) {
  const [readerShare, setReaderShareState] = useState(
    DEFAULT_COMPACT_READER_SHARE,
  );
  const [defsShare, setDefsShareState] = useState(DEFAULT_WIDE_DEFS_SHARE);
  const [formDefsPx, setFormDefsPx] = useState<number | null>(null);
  const [prevFormOpen, setPrevFormOpen] = useState(formOpen);

  if (formOpen !== prevFormOpen) {
    setPrevFormOpen(formOpen);
    setFormDefsPx(null);
  }

  useLayoutEffect(() => {
    setReaderShareState(readStoredReaderShare());
    setDefsShareState(readStoredDefsShare());
  }, []);

  function setReaderShare(share: number) {
    setReaderShareState(clampReaderShare(share));
  }

  function commitReaderShare(share: number) {
    const next = clampReaderShare(share);
    setReaderShareState(next);
    writeStoredReaderShare(next);
  }

  function setDefsShare(share: number) {
    setDefsShareState(clampDefsShare(share));
  }

  function commitDefsShare(share: number) {
    const next = clampDefsShare(share);
    setDefsShareState(next);
    writeStoredDefsShare(next);
  }

  const compactReaderFr = Math.round(readerShare * 100);
  const compactDefsFr = 100 - compactReaderFr;
  const wideDefsFr = Math.round(defsShare * 100);
  const wideReaderFr = 100 - wideDefsFr;

  return {
    readerShare,
    defsShare,
    formDefsPx,
    compactReaderFr,
    compactDefsFr,
    wideDefsFr,
    wideReaderFr,
    setReaderShare,
    commitReaderShare,
    setDefsShare,
    commitDefsShare,
    setFormDefsPx,
  };
}

export type PanelSplitApi = ReturnType<typeof usePanelSplit>;
