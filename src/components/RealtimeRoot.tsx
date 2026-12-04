"use client";

import { RealtimeProvider } from "@upstash/realtime/client";
import type { ReactNode } from "react";

export function RealtimeRoot({ children }: { children: ReactNode }) {
  return (
    <RealtimeProvider
      api={{ url: "/api/realtime", withCredentials: true }}
      maxReconnectAttempts={1000}
    >
      {children}
    </RealtimeProvider>
  );
}
