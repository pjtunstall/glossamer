"use client";

import type { ReactNode } from "react";
import { LibraryStreamProvider } from "@/lib/realtime/browserClient";

export function RealtimeRoot({ children }: { children: ReactNode }) {
  return <LibraryStreamProvider>{children}</LibraryStreamProvider>;
}
