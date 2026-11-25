"use client";

import type { TextRow } from "@/lib/db/types";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronIcon } from "./icons";

type TextSwitcherProps = {
  texts: TextRow[];
  activeId: string | null;
  showForm: boolean;
  label: string;
  title?: string;
  onSelect: (id: string) => void;
};

export function TextSwitcher({
  texts,
  activeId,
  showForm,
  label,
  title,
  onSelect,
}: TextSwitcherProps) {
  const textSwitcherId = useId();
  const textSwitcherMenuId = useId();
  const textSwitcherRef = useRef<HTMLDivElement>(null);
  const textSwitcherTriggerRef = useRef<HTMLButtonElement>(null);
  const textSwitcherMenuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, width: 0 });
  const closeKey = `${activeId ?? ""}\0${showForm}`;
  const [openKey, setOpenKey] = useState(closeKey);

  useEffect(() => {
    if (!open) return;

    function placeMenu() {
      const trigger = textSwitcherTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const margin = 8;
      const width = Math.min(
        Math.max(rect.width, 16 * 16),
        window.innerWidth - margin * 2,
      );
      let left = rect.left;
      if (left + width > window.innerWidth - margin) {
        left = rect.right - width;
      }
      left = Math.max(margin, left);

      let top = rect.bottom + 6;
      const estimatedMaxHeight = Math.min(window.innerHeight * 0.5, 20 * 16);
      if (top + estimatedMaxHeight > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - 6 - estimatedMaxHeight);
      }

      setMenuPos({ top, left, width });
    }

    placeMenu();

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      const inTrigger = textSwitcherRef.current?.contains(target);
      const inMenu = textSwitcherMenuRef.current?.contains(target);
      if (!inTrigger && !inMenu) setOpen(false);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    window.addEventListener("resize", placeMenu);
    window.addEventListener("scroll", placeMenu, true);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", placeMenu, true);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (openKey !== closeKey) {
    setOpenKey(closeKey);
    setOpen(false);
  }

  return (
    <div className="reader-switcher" ref={textSwitcherRef}>
      <button
        type="button"
        ref={textSwitcherTriggerRef}
        id={textSwitcherId}
        className="reader-switcher__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={textSwitcherMenuId}
        title={title}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        <span className="reader-switcher__label">{label}</span>
        <span className="reader-switcher__chevron" aria-hidden="true">
          <ChevronIcon />
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={textSwitcherMenuRef}
              id={textSwitcherMenuId}
              className="reader-switcher__menu"
              role="menu"
              aria-labelledby={textSwitcherId}
              style={{
                top: menuPos.top,
                left: menuPos.left,
                width: menuPos.width,
              }}
            >
              {texts.map((text) => (
                <button
                  key={text.id}
                  type="button"
                  role="menuitem"
                  className="reader-switcher__item"
                  aria-current={
                    !showForm && text.id === activeId ? "true" : undefined
                  }
                  onClick={() => {
                    onSelect(text.id);
                    setOpen(false);
                  }}
                >
                  {text.title} ({text.languageLabel})
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
