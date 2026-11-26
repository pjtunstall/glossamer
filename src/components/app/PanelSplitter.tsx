"use client";

import {
  COMPACT_LAYOUT_MQ,
  MAX_PANEL_SHARE,
  MIN_PANEL_SHARE,
  clampDefsShare,
  clampReaderShare,
  defsShareFromPointer,
  readerShareFromPointer,
} from "@/lib/panelSplit";
import {
  useLayoutEffect,
  useRef,
  useState,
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
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const mq = window.matchMedia(COMPACT_LAYOUT_MQ);
    function sync() {
      setCompact(mq.matches);
    }
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  function shareFromEvent(clientX: number, clientY: number): number {
    const panels = panelsRef.current;
    if (!panels) {
      return compact ? split.readerShare : split.defsShare;
    }
    const rect = panels.getBoundingClientRect();
    if (compact) {
      const splitterHeight = handleRef.current?.offsetHeight ?? 0;
      return readerShareFromPointer(
        clientY,
        rect.top,
        rect.height,
        splitterHeight,
      );
    }
    const splitterWidth = handleRef.current?.offsetWidth ?? 0;
    return defsShareFromPointer(clientX, rect.left, rect.width, splitterWidth);
  }

  function applyShare(share: number) {
    if (compact) split.setReaderShare(share);
    else split.setDefsShare(share);
  }

  function commitShare(share: number) {
    if (compact) split.commitReaderShare(share);
    else split.commitDefsShare(share);
  }

  function splittingClass() {
    return compact ? "is-panel-splitting-row" : "is-panel-splitting-col";
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    document.documentElement.classList.add(splittingClass());
    applyShare(shareFromEvent(event.clientX, event.clientY));
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    applyShare(shareFromEvent(event.clientX, event.clientY));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    document.documentElement.classList.remove(
      "is-panel-splitting-row",
      "is-panel-splitting-col",
    );
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    commitShare(shareFromEvent(event.clientX, event.clientY));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next: number | null = null;
    if (compact) {
      if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        next = split.readerShare - KEYBOARD_STEP;
      } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        next = split.readerShare + KEYBOARD_STEP;
      } else if (event.key === "Home") {
        next = MIN_PANEL_SHARE;
      } else if (event.key === "End") {
        next = MAX_PANEL_SHARE;
      }
      if (next == null) return;
      event.preventDefault();
      split.commitReaderShare(clampReaderShare(next));
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = split.defsShare - KEYBOARD_STEP;
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = split.defsShare + KEYBOARD_STEP;
    } else if (event.key === "Home") {
      next = MIN_PANEL_SHARE;
    } else if (event.key === "End") {
      next = MAX_PANEL_SHARE;
    }
    if (next == null) return;
    event.preventDefault();
    split.commitDefsShare(clampDefsShare(next));
  }

  const valueNow = Math.round(
    (compact ? split.readerShare : split.defsShare) * 100,
  );

  return (
    <div
      ref={handleRef}
      className="panel-splitter"
      role="separator"
      aria-orientation={compact ? "horizontal" : "vertical"}
      aria-controls="reader-panel definitions-panel"
      aria-valuemin={Math.round(MIN_PANEL_SHARE * 100)}
      aria-valuemax={Math.round(MAX_PANEL_SHARE * 100)}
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
