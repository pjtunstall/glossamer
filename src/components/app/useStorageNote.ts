"use client";

import { useState } from "react";

export function useStorageNote() {
  const [storageNote, setStorageNote] = useState<string | null>(null);

  return {
    storageNote,
    setStorageNote,
  };
}

export type StorageNoteApi = ReturnType<typeof useStorageNote>;
