"use client";

import { useRef, useState } from "react";

export function useStorageNote() {
  const [storageNote, setStorageNoteState] = useState<string | null>(null);
  const [noteRetry, setNoteRetry] = useState(false);
  const noteRetryRef = useRef(false);

  function setStorageNote(message: string | null) {
    setStorageNoteState(message);
    noteRetryRef.current = false;
    setNoteRetry(false);
  }

  function showParkedNote(message: string) {
    setStorageNoteState(message);
    noteRetryRef.current = true;
    setNoteRetry(true);
  }

  return {
    storageNote,
    noteRetry,
    noteRetryRef,
    setStorageNote,
    showParkedNote,
  };
}

export type StorageNoteApi = ReturnType<typeof useStorageNote>;
