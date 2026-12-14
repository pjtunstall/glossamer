import { isValidId } from "@/lib/validateLimits";

export const HOME_HREF = "/";
export const INFO_HREF = "/info";
export const LEGAL_HREF = "/legal";

export type ReaderRoute =
  | { kind: "home" }
  | { kind: "info" }
  | { kind: "legal" }
  | { kind: "invalid" }
  | { kind: "passage"; id: string; page: number };

/** `page` is 1-based. `0` means the segment was not a canonical page number. */
const PAGE_NUMBER = /^[1-9]\d{0,5}$/;
const PASSAGE_PATH = /^\/t\/([^/]+)\/([^/]+)$/;

function stripTrailingSlash(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

export function parseReaderPath(pathname: string): ReaderRoute {
  const path = stripTrailingSlash(pathname);
  if (path === HOME_HREF) return { kind: "home" };
  if (path === INFO_HREF) return { kind: "info" };
  if (path === LEGAL_HREF) return { kind: "legal" };
  const match = PASSAGE_PATH.exec(path);
  if (!match) return { kind: "home" };
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return { kind: "invalid" };
  }
  if (!isValidId(id)) return { kind: "invalid" };
  const rawPage = match[2];
  if (!PAGE_NUMBER.test(rawPage)) return { kind: "passage", id, page: 0 };
  return { kind: "passage", id, page: Number(rawPage) };
}

export function passageHref(id: string, page: number): string {
  return `/t/${encodeURIComponent(id)}/${page}`;
}

/**
 * Address to replace the current one with, when the current address cannot
 * be shown. `null` means the address can stay.
 */
export function readerUrlFix(input: {
  route: ReaderRoute;
  showForm: boolean;
  textIds: readonly string[];
  activeId: string | null;
  /** 1-based page of `activeId`, used when `/` should name that passage. */
  activePage: number;
  /** How many pages `activeId` has. `0` when it is not loaded. */
  activePageCount: number;
  /** How many pages the passage in the address has. `0` when it is absent. */
  routePageCount: number;
}): string | null {
  const {
    route,
    showForm,
    textIds,
    activeId,
    activePage,
    activePageCount,
    routePageCount,
  } = input;

  function openableId(): string | null {
    if (activeId && textIds.includes(activeId)) return activeId;
    if (textIds.length > 0) return textIds[textIds.length - 1]!;
    return null;
  }

  if (route.kind === "info" || route.kind === "legal") return null;

  if (route.kind === "invalid") {
    if (showForm) return HOME_HREF;
    const id = openableId();
    return id ? passageHref(id, 1) : HOME_HREF;
  }

  if (route.kind === "passage") {
    if (!textIds.includes(route.id)) {
      if (showForm) return HOME_HREF;
      const id = openableId();
      return id ? passageHref(id, 1) : HOME_HREF;
    }
    const count = Math.max(1, routePageCount);
    const page = Math.min(Math.max(route.page, 1), count);
    if (page !== route.page) return passageHref(route.id, page);
    return null;
  }

  if (showForm || textIds.length === 0) return null;
  const id = openableId();
  if (!id) return null;
  const count = Math.max(1, activePageCount);
  const page = Math.min(Math.max(activePage, 1), count);
  return passageHref(id, page);
}
