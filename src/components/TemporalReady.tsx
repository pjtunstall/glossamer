"use client";

import type { ReactNode } from "react";

// Safari does not ship Temporal yet. Load the polyfill before the app reads the clock.
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal
if (typeof Temporal === "undefined") {
  const polyfill = await import("temporal-polyfill");
  globalThis.Temporal = polyfill.Temporal;
  Date.prototype.toTemporalInstant = polyfill.toTemporalInstant;
}

export function TemporalReady({ children }: { children: ReactNode }) {
  return children;
}
