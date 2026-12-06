"use client";

import { AnimatedEllipsis } from "@/components/AnimatedEllipsis";
import { BrandMark } from "@/components/BrandMark";
import { useEffect, useState } from "react";

export type LoadNote = "checking" | "loading";

const LOAD_NOTE: Record<LoadNote, string> = {
  checking: "Checking for saved texts…",
  loading: "Loading saved texts…",
};

/** A wait shorter than this never shows a sentence. */
const NOTE_DELAY_MS = 200;

function useDelayedFlag(active: boolean, delayMs: number) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!active) {
      setShow(false);
      return;
    }
    const id = setTimeout(() => setShow(true), delayMs);
    return () => clearTimeout(id);
  }, [active, delayMs]);

  return show;
}

export function LoadingScreen({ note }: { note: LoadNote | null }) {
  const showNote = useDelayedFlag(note !== null, NOTE_DELAY_MS);

  return (
    <div className="app">
      <header className="site-header">
        <h1 className="brand">
          <BrandMark className="brand__mark brand__mark--busy" />
          <span>Glossamer</span>
        </h1>
      </header>
      {showNote && note ? (
        <p className="field__hint loading-note wait-note" role="status">
          <AnimatedEllipsis text={LOAD_NOTE[note]} />
        </p>
      ) : null}
    </div>
  );
}
