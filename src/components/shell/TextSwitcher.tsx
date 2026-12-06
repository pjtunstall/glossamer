"use client";

import type { TextItem } from "@/lib/store/types";
import { useId, useLayoutEffect, useRef, useState, type ToggleEvent } from "react";
import { ChevronIcon } from "./icons";

type TextSwitcherProps = {
  texts: TextItem[];
  activeId: string | null;
  showForm: boolean;
  label: string;
  title?: string;
  onSelect: (id: string) => void;
};

function anchorPositioning(): boolean {
  return typeof CSS !== "undefined" && CSS.supports("position-area: block-end");
}

/** Place the menu when CSS anchor positioning is unavailable. */
function placeMenu(trigger: HTMLButtonElement, menu: HTMLElement) {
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

  const maxHeight = Math.min(window.innerHeight * 0.5, 20 * 16);
  const height = Math.min(menu.scrollHeight || maxHeight, maxHeight);
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - 6 - height);
  }

  menu.style.position = "fixed";
  menu.style.inset = "auto";
  menu.style.margin = "0";
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
  menu.style.width = `${width}px`;
}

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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const closeKey = `${activeId ?? ""}\0${showForm}`;

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu?.matches(":popover-open")) menu.hidePopover();
  }, [closeKey]);

  useLayoutEffect(() => {
    if (!open || anchorPositioning()) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    placeMenu(trigger, menu);

    function onMove() {
      const nextTrigger = triggerRef.current;
      const nextMenu = menuRef.current;
      if (!nextTrigger || !nextMenu) return;
      placeMenu(nextTrigger, nextMenu);
    }

    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open]);

  return (
    <div className="reader-switcher">
      <button
        type="button"
        ref={triggerRef}
        id={textSwitcherId}
        className="reader-switcher__trigger"
        popoverTarget={textSwitcherMenuId}
        aria-expanded={open}
        aria-controls={textSwitcherMenuId}
        title={title}
      >
        <span className="reader-switcher__label">{label}</span>
        <span className="reader-switcher__chevron" aria-hidden="true">
          <ChevronIcon />
        </span>
      </button>
      <div
        ref={menuRef}
        id={textSwitcherMenuId}
        popover="auto"
        className="reader-switcher__menu"
        aria-labelledby={textSwitcherId}
        onToggle={(event: ToggleEvent<HTMLDivElement>) => {
          const next = event.newState === "open";
          setOpen(next);
          if (!next || anchorPositioning()) return;
          const trigger = triggerRef.current;
          const menu = menuRef.current;
          if (trigger && menu) placeMenu(trigger, menu);
        }}
      >
        {texts.map((text) => (
          <button
            key={text.id}
            type="button"
            className="reader-switcher__item"
            aria-current={!showForm && text.id === activeId ? "true" : undefined}
            onClick={() => {
              onSelect(text.id);
              if (menuRef.current?.matches(":popover-open")) {
                menuRef.current.hidePopover();
              }
            }}
          >
            {text.title} ({text.languageLabel})
          </button>
        ))}
      </div>
    </div>
  );
}
