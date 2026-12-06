"use client";

import { PALETTES, type PaletteId } from "@/lib/palette";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

type PaletteMenuProps = {
  palette: PaletteId;
  onChoose: (id: PaletteId) => void;
  onPicked: () => void;
};

const SWATCH_COUNT = 5;
const OPEN_DELAY_MS = 90;
const CLOSE_DELAY_MS = 200;

function anchorPositioning(): boolean {
  return typeof CSS !== "undefined" && CSS.supports("position-area: inline-end");
}

function canHover(): boolean {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function showAnchored(menu: HTMLElement, trigger: HTMLElement) {
  const show = menu.showPopover as (options?: { source?: HTMLElement }) => void;
  try {
    show.call(menu, { source: trigger });
  } catch {
    menu.showPopover();
  }
}

/** Place the submenu when CSS anchor positioning is unavailable. */
function placeSubmenu(trigger: HTMLElement, menu: HTMLElement) {
  const rect = trigger.getBoundingClientRect();
  const margin = 8;
  const gap = 4;
  const width = Math.max(menu.offsetWidth, 220);
  const height = menu.offsetHeight;
  const roomEnd = window.innerWidth - rect.right - margin;
  const roomStart = rect.left - margin;
  let left =
    roomEnd >= width || roomEnd >= roomStart
      ? rect.right + gap
      : rect.left - gap - width;
  left = Math.max(margin, Math.min(left, window.innerWidth - margin - width));
  let top = rect.top;
  if (top + height > window.innerHeight - margin) {
    top = Math.max(margin, window.innerHeight - margin - height);
  }
  menu.style.position = "fixed";
  menu.style.margin = "0";
  menu.style.inset = "auto";
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

function focusItem(group: HTMLElement | null, index: number) {
  if (!group) return;
  const items = [...group.querySelectorAll<HTMLButtonElement>("button")].filter(
    (item) => !item.disabled,
  );
  items[index]?.focus({ preventScroll: true });
}

export function PaletteMenu({ palette, onChoose, onPicked }: PaletteMenuProps) {
  const triggerId = useId();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef(0);
  const closeTimer = useRef(0);
  const enterOnOpen = useRef(false);
  const stopBridge = useRef<(() => void) | null>(null);
  const lastPointer = useRef<string>("mouse");
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const menuGroup = group;
    menuGroup.setAttribute("focusgroup", "menu nomemory");
    if ("focusGroup" in HTMLElement.prototype) return;

    menuGroup.setAttribute("role", "menu");
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = [...menuGroup.querySelectorAll("button")].filter(
        (item) =>
          item.closest("[focusgroup]") === menuGroup &&
          !item.disabled &&
          item.getAttribute("aria-disabled") !== "true",
      );
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      if (current < 0) return;
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) %
              items.length;
      event.preventDefault();
      event.stopImmediatePropagation();
      items[next]?.focus({ preventScroll: true });
    }
    menuGroup.addEventListener("keydown", onKeyDown, true);
    return () => menuGroup.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    const trigger = triggerRef.current;
    const parent = trigger?.parentElement;
    if (!trigger || !parent) return;
    const triggerEl = trigger;
    const parentEl = parent;

    function onOver(event: Event) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (target === parentEl || triggerEl.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      window.clearTimeout(openTimer.current);
      const menu = menuRef.current;
      if (menu?.matches(":popover-open")) menu.hidePopover();
    }

    parentEl.addEventListener("pointerover", onOver);
    return () => {
      parentEl.removeEventListener("pointerover", onOver);
      window.clearTimeout(openTimer.current);
      window.clearTimeout(closeTimer.current);
      stopBridge.current?.();
    };
  }, []);

  function openMenu(enter: boolean) {
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;
    window.clearTimeout(closeTimer.current);
    enterOnOpen.current = enter;
    if (!menu.matches(":popover-open")) {
      showAnchored(menu, trigger);
      return;
    }
    if (enter) focusItem(groupRef.current, 0);
  }

  function scheduleOpen() {
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => openMenu(false), OPEN_DELAY_MS);
  }

  function scheduleClose() {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      const menu = menuRef.current;
      const trigger = triggerRef.current;
      if (!menu?.matches(":popover-open")) return;
      if (trigger?.matches(":hover") || menu.matches(":hover")) return;
      menu.hidePopover();
    }, CLOSE_DELAY_MS);
  }

  function startBridge(event: ReactPointerEvent<HTMLButtonElement>) {
    const submenu = menuRef.current;
    if (!submenu || !canHover() || !submenu.matches(":popover-open")) return;
    const panel = submenu;
    stopBridge.current?.();
    const rect = panel.getBoundingClientRect();
    const left = event.clientX < rect.left;
    if (!left && event.clientX <= rect.right) return;
    panel.style.setProperty("--pointer-x", `${event.clientX - rect.left}px`);
    panel.style.setProperty("--pointer-y", `${event.clientY - rect.top}px`);
    panel.dataset.bridge = "";
    let timer = window.setTimeout(stop, 300);
    let lastX = event.clientX;

    function stop() {
      window.clearTimeout(timer);
      panel.removeEventListener("pointermove", extend);
      panel.removeEventListener("toggle", stop);
      if (panel.dataset.bridge != null) delete panel.dataset.bridge;
      if (stopBridge.current === stop) stopBridge.current = null;
    }

    function extend(move: globalThis.PointerEvent) {
      const turnedAway = left ? move.clientX < lastX : move.clientX > lastX;
      if (move.target !== panel || turnedAway) {
        stop();
        return;
      }
      lastX = move.clientX;
      window.clearTimeout(timer);
      timer = window.setTimeout(stop, 300);
    }

    stopBridge.current = stop;
    panel.addEventListener("pointermove", extend);
    panel.addEventListener("toggle", stop);
  }

  function focusIfHit(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== "mouse") return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    if (!hit || !event.currentTarget.contains(hit)) return;
    if (document.activeElement === event.currentTarget) return;
    event.currentTarget.focus({ preventScroll: true });
  }

  function choose(id: PaletteId) {
    onChoose(id);
    if (menuRef.current?.matches(":popover-open")) menuRef.current.hidePopover();
    onPicked();
  }

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    event.stopPropagation();
    triggerRef.current?.focus({ preventScroll: true });
    if (menuRef.current?.matches(":popover-open")) menuRef.current.hidePopover();
  }

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="header-menu__item header-menu__item--subtrigger"
        aria-haspopup="menu"
        aria-expanded={expanded}
        aria-controls={menuId}
        onClick={(event) => {
          const menu = menuRef.current;
          if (!menu) return;
          const open = menu.matches(":popover-open");
          const keyboard = event.detail === 0;
          if (lastPointer.current === "touch" || keyboard) {
            if (open) menu.hidePopover();
            else openMenu(keyboard);
            return;
          }
          if (!open) openMenu(false);
        }}
        onPointerEnter={(event) => {
          lastPointer.current = event.pointerType;
          if (event.pointerType === "touch") return;
          scheduleOpen();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "touch") return;
          const menu = menuRef.current;
          if (!menu?.matches(":popover-open")) {
            window.clearTimeout(openTimer.current);
            return;
          }
          startBridge(event);
          scheduleClose();
        }}
        onPointerMove={focusIfHit}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) openMenu(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowRight") return;
          event.preventDefault();
          openMenu(true);
        }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && menuRef.current?.contains(next)) return;
          scheduleClose();
        }}
      >
        Change palette
        <span className="header-menu__hint" aria-hidden="true">
          ›
        </span>
      </button>
      <div
        ref={menuRef}
        id={menuId}
        popover="auto"
        className="header-menu header-menu--sub"
        onToggle={(event) => {
          const open = event.newState === "open";
          setExpanded(open);
          if (!open) {
            stopBridge.current?.();
            return;
          }
          const trigger = triggerRef.current;
          const menu = menuRef.current;
          if (trigger && menu && !anchorPositioning()) placeSubmenu(trigger, menu);
          if (enterOnOpen.current) {
            enterOnOpen.current = false;
            focusItem(groupRef.current, 0);
          }
        }}
        onPointerEnter={() => {
          window.clearTimeout(closeTimer.current);
        }}
        onPointerLeave={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && triggerRef.current?.contains(next)) return;
          scheduleClose();
        }}
        onKeyDown={onMenuKeyDown}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next)) return;
          if (next instanceof Node && triggerRef.current?.contains(next)) return;
          if (menuRef.current?.matches(":popover-open")) menuRef.current.hidePopover();
        }}
      >
        <div ref={groupRef} aria-labelledby={triggerId}>
          <div role="group" aria-label="Palettes">
            {PALETTES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="header-menu__item"
                role="menuitemradio"
                aria-checked={palette === item.id}
                onPointerMove={focusIfHit}
                onClick={() => choose(item.id)}
              >
                {item.label}
                <span
                  className={`palette-swatch palette-swatch--${item.id}`}
                  aria-hidden="true"
                >
                  {Array.from({ length: SWATCH_COUNT }, (_, index) => (
                    <span key={index} />
                  ))}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
