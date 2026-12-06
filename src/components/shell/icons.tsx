import type { ReactNode } from "react";

export function BookIcon() {
  return (
    <svg
      className="header-defs-toggle__icon"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 3.5v9.25" />
      <path d="M8 3.5C6.2 2.6 3.8 2.7 2.5 3.4v8.3c1.5-.8 3.8-.9 5.5.1" />
      <path d="M8 3.5c1.8-.9 4.2-.8 5.5-.1v8.3c-1.5-.8-3.8-.9-5.5.1" />
    </svg>
  );
}

export function SearchIcon() {
  return (
    <svg
      className="header-search__icon"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.25 10.25 13.5 13.5" />
    </svg>
  );
}

export function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" focusable="false">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.5 5.5 8 10l4.5-4.5"
      />
    </svg>
  );
}

function ActionGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function PlusIcon() {
  return (
    <ActionGlyph>
      <path d="M8 3.25v9.5" />
      <path d="M3.25 8h9.5" />
    </ActionGlyph>
  );
}

export function PenIcon() {
  return (
    <ActionGlyph>
      <path d="M9.4 2.6 13.4 6.6 5.6 14.4 1.6 14.8 2 10.8z" />
      <path d="M8 4 12 8" />
    </ActionGlyph>
  );
}

export function BinIcon() {
  return (
    <ActionGlyph>
      <path d="M3.25 4.25h9.5" />
      <path d="M6.25 4.25V2.75h3.5v1.5" />
      <path d="M4.4 4.25 5 13.25h6l.6-9" />
      <path d="M6.75 6.5v4.25" />
      <path d="M9.25 6.5v4.25" />
    </ActionGlyph>
  );
}

function PagerGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function PageFirstIcon() {
  return (
    <PagerGlyph>
      <path d="M4.5 3.5v9" />
      <path d="M12 3.5 7.5 8 12 12.5" />
    </PagerGlyph>
  );
}

export function PagePrevIcon() {
  return (
    <PagerGlyph>
      <path d="M10 3.5 5.5 8 10 12.5" />
    </PagerGlyph>
  );
}

export function PageNextIcon() {
  return (
    <PagerGlyph>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </PagerGlyph>
  );
}

export function PageLastIcon() {
  return (
    <PagerGlyph>
      <path d="M11.5 3.5v9" />
      <path d="M4 3.5 8.5 8 4 12.5" />
    </PagerGlyph>
  );
}
