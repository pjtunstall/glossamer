"use client";

import {
  COMPACT_LAYOUT_MQ,
  DEFAULT_FORM_ASIDE_DEFS_REM,
  MAX_PANEL_SHARE,
  MIN_FORM_ASIDE_DEFS_REM,
  MIN_FORM_ASIDE_READER_REM,
  MIN_PANEL_SHARE,
  clampDefsShare,
  clampFormAsideDefsPx,
  clampReaderShare,
  defsShareFromPointer,
  formAsideDefsPxFromPointer,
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
  /** Compact layout with the text form open: definitions column on the left. */
  formAside: boolean;
};

const KEYBOARD_STEP = 0.05;

type SplitAxis = "row" | "column" | "form";

function rootFontPx(): number {
  const size = Number.parseFloat(
    getComputedStyle(document.documentElement).fontSize,
  );
  return Number.isFinite(size) && size > 0 ? size : 16;
}

export function PanelSplitter({
  panelsRef,
  split,
  formAside,
}: PanelSplitterProps) {
  const handleRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [compact, setCompact] = useState(false);
  const [formAria, setFormAria] = useState({ min: 20, now: 40, max: 80 });

  useLayoutEffect(() => {
    const mq = window.matchMedia(COMPACT_LAYOUT_MQ);
    function sync() {
      setCompact(mq.matches);
    }
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const axis: SplitAxis = compact && formAside ? "form" : compact ? "row" : "column";

  useLayoutEffect(() => {
    if (axis !== "form") return;
    const panels = panelsRef.current;
    if (!panels) return;
    const root = rootFontPx();
    const splitterWidth = handleRef.current?.offsetWidth ?? 0;
    const usable = Math.max(1, panels.clientWidth);
    const min = MIN_FORM_ASIDE_DEFS_REM * root;
    const max = Math.max(
      min,
      panels.clientWidth - splitterWidth - MIN_FORM_ASIDE_READER_REM * root,
    );
    const now = clampFormAsideDefsPx(
      split.formDefsPx ?? DEFAULT_FORM_ASIDE_DEFS_REM * root,
      panels.clientWidth,
      splitterWidth,
      root,
    );
    const minPct = Math.round((min / usable) * 100);
    const maxPct = Math.max(minPct, Math.round((max / usable) * 100));
    setFormAria({
      min: minPct,
      now: Math.min(maxPct, Math.max(minPct, Math.round((now / usable) * 100))),
      max: maxPct,
    });
  }, [axis, panelsRef, split.formDefsPx]);

  function shareFromEvent(clientX: number, clientY: number): number {
    const panels = panelsRef.current;
    if (!panels) {
      return axis === "row" ? split.readerShare : split.defsShare;
    }
    const rect = panels.getBoundingClientRect();
    if (axis === "row") {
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

  function formWidthFromPointer(clientX: number): number {
    const panels = panelsRef.current;
    const root = rootFontPx();
    if (!panels) return DEFAULT_FORM_ASIDE_DEFS_REM * root;
    const rect = panels.getBoundingClientRect();
    const splitterWidth = handleRef.current?.offsetWidth ?? 0;
    return formAsideDefsPxFromPointer(
      clientX,
      rect.left,
      rect.width,
      splitterWidth,
      root,
    );
  }

  function applyShare(share: number) {
    if (axis === "row") split.setReaderShare(share);
    else split.setDefsShare(share);
  }

  function commitShare(share: number) {
    if (axis === "row") split.commitReaderShare(share);
    else split.commitDefsShare(share);
  }

  function splittingClass() {
    return axis === "row" ? "is-panel-splitting-row" : "is-panel-splitting-col";
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    document.documentElement.classList.add(splittingClass());
    if (axis === "form") {
      split.setFormDefsPx(formWidthFromPointer(event.clientX));
      return;
    }
    applyShare(shareFromEvent(event.clientX, event.clientY));
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    if (axis === "form") {
      split.setFormDefsPx(formWidthFromPointer(event.clientX));
      return;
    }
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
    if (axis === "form") {
      split.setFormDefsPx(formWidthFromPointer(event.clientX));
      return;
    }
    commitShare(shareFromEvent(event.clientX, event.clientY));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (axis === "form") {
      onFormKeyDown(event);
      return;
    }

    let next: number | null = null;
    if (axis === "row") {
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

  function onFormKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const panels = panelsRef.current;
    const root = rootFontPx();
    const current = split.formDefsPx ?? DEFAULT_FORM_ASIDE_DEFS_REM * root;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = current - root;
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = current + root;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = Number.POSITIVE_INFINITY;
    }
    if (next == null) return;
    event.preventDefault();
    const splitterWidth = handleRef.current?.offsetWidth ?? 0;
    split.setFormDefsPx(
      clampFormAsideDefsPx(
        next,
        panels?.clientWidth ?? 0,
        splitterWidth,
        root,
      ),
    );
  }

  const valueNow =
    axis === "form"
      ? formAria.now
      : Math.round((axis === "row" ? split.readerShare : split.defsShare) * 100);
  const valueMin =
    axis === "form" ? formAria.min : Math.round(MIN_PANEL_SHARE * 100);
  const valueMax =
    axis === "form" ? formAria.max : Math.round(MAX_PANEL_SHARE * 100);

  return (
    <div
      ref={handleRef}
      className="panel-splitter"
      role="separator"
      aria-orientation={axis === "row" ? "horizontal" : "vertical"}
      aria-controls="reader-panel definitions-panel"
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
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
