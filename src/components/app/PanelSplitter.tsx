"use client";

import {
  MAX_READER_SHARE,
  MIN_READER_SHARE,
  clampReaderShare,
  readerShareFromPointer,
} from "@/lib/panelSplit";
import {
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type { PanelSplitApi } from "./usePanelSplit";

type PanelSplitterProps = {
  panelsRef: RefObject<HTMLDivElement | null>;
  split: PanelSplitApi;
};

const KEYBOARD_STEP = 0.05;

export function PanelSplitter({ panelsRef, split }: PanelSplitterProps) {
  const handleRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  function shareFromEvent(clientY: number): number {
    const panels = panelsRef.current;
    if (!panels) return split.readerShare;
    const rect = panels.getBoundingClientRect();
    const splitterHeight = handleRef.current?.offsetHeight ?? 0;
    return readerShareFromPointer(
      clientY,
      rect.top,
      rect.height,
      splitterHeight,
    );
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    document.documentElement.classList.add("is-panel-splitting");
    split.setReaderShare(shareFromEvent(event.clientY));
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    split.setReaderShare(shareFromEvent(event.clientY));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    document.documentElement.classList.remove("is-panel-splitting");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    split.commitReaderShare(shareFromEvent(event.clientY));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next: number | null = null;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      next = split.readerShare - KEYBOARD_STEP;
    } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      next = split.readerShare + KEYBOARD_STEP;
    } else if (event.key === "Home") {
      next = MIN_READER_SHARE;
    } else if (event.key === "End") {
      next = MAX_READER_SHARE;
    }
    if (next == null) return;
    event.preventDefault();
    split.commitReaderShare(clampReaderShare(next));
  }

  const valueNow = Math.round(split.readerShare * 100);

  return (
    <div
      ref={handleRef}
      className="panel-splitter"
      role="separator"
      aria-orientation="horizontal"
      aria-controls="reader-panel definitions-panel"
      aria-valuemin={Math.round(MIN_READER_SHARE * 100)}
      aria-valuemax={Math.round(MAX_READER_SHARE * 100)}
      aria-valuenow={valueNow}
      aria-label="Resize reader and definitions"
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <span className="panel-splitter__grip" aria-hidden="true" />
    </div>
  );
}
