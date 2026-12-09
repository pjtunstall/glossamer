"use client";

import { RealtimeContext } from "@upstash/realtime/client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ContextType,
  type ReactNode,
} from "react";
import { REALTIME_MAX_RECONNECT_ATTEMPTS } from "@/lib/config";
import { quietStreamWaitMs, reconnectWaitMs } from "@/lib/net/jitter";

const MAX_REMEMBERED_IDS = 1_000;
const CHANNEL_DEBOUNCE_MS = 25;
const STREAM_ID = /^\d+-\d+$/;

type RealtimeApi = NonNullable<ContextType<typeof RealtimeContext>>;
type Status = RealtimeApi["status"];
type Incoming = Parameters<Parameters<RealtimeApi["register"]>[2]>[0];

type Sub = {
  channels: Set<string>;
  cb: (msg: Incoming) => void;
};

type TimerSlot = { current: ReturnType<typeof setTimeout> | null };

function clearTimer(slot: TimerSlot) {
  if (slot.current !== null) {
    clearTimeout(slot.current);
    slot.current = null;
  }
}

function channelsKey(channels: Iterable<string>): string {
  return JSON.stringify([...channels].sort());
}

function userMessage(
  record: Record<string, unknown>,
): { message: Incoming; id: string; channel: string } | null {
  const { id, event, channel } = record;
  if (typeof id !== "string" || !STREAM_ID.test(id)) return null;
  if (typeof event !== "string" || typeof channel !== "string") return null;
  return { message: record as Incoming, id, channel };
}

/**
 * One EventSource for the signed-in library stream.
 * A failed stream is closed here, then opened again after {@link reconnectWaitMs}.
 * Leaving it to the browser would retry every tab on the same interval.
 */
export function LibraryStreamProvider({
  children,
  url = "/api/realtime",
  withCredentials = true,
  maxReconnectAttempts = REALTIME_MAX_RECONNECT_ATTEMPTS,
}: {
  children: ReactNode;
  url?: string;
  withCredentials?: boolean;
  maxReconnectAttempts?: number;
}) {
  const [status, setStatus] = useState<Status>("disconnected");
  const subsRef = useRef(new Map<string, Sub>());
  const sourceRef = useRef<EventSource | null>(null);
  const connectedKeyRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptsRef = useRef(0);
  const lastAckRef = useRef(new Map<string, string>());
  const deliveredRef = useRef(new Map<string, Set<string>>());
  const replaySinceRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const connectRef = useRef<(opts?: { replayEventsSince?: number }) => void>(
    () => {},
  );

  function neededChannels(): Set<string> {
    const channels = new Set<string>();
    for (const sub of subsRef.current.values()) {
      for (const channel of sub.channels) channels.add(channel);
    }
    return channels;
  }

  function stopSource() {
    const source = sourceRef.current;
    sourceRef.current = null;
    connectedKeyRef.current = null;
    clearTimer(reconnectTimerRef);
    clearTimer(pingTimerRef);
    source?.close();
  }

  function armPing() {
    clearTimer(pingTimerRef);
    pingTimerRef.current = setTimeout(() => {
      pingTimerRef.current = null;
      connectRef.current();
    }, quietStreamWaitMs());
  }

  function remember(channel: string, id: string): boolean {
    let delivered = deliveredRef.current.get(channel);
    if (!delivered) {
      delivered = new Set();
      deliveredRef.current.set(channel, delivered);
    }
    if (delivered.has(id)) return false;
    delivered.add(id);
    if (delivered.size > MAX_REMEMBERED_IDS) {
      const oldest = delivered.values().next().value;
      if (oldest !== undefined) delivered.delete(oldest);
    }
    return true;
  }

  function publish(message: Incoming, channel: string) {
    for (const sub of subsRef.current.values()) {
      if (sub.channels.has(channel)) sub.cb(message);
    }
  }

  const onPayload = useCallback((record: Record<string, unknown>) => {
    if (typeof record.type === "string") {
      if (record.type === "connected" && typeof record.channel === "string") {
        if (typeof record.cursor === "string" && STREAM_ID.test(record.cursor)) {
          lastAckRef.current.set(record.channel, record.cursor);
        }
      } else if (
        record.type === "reconnect" &&
        typeof record.timestamp === "number"
      ) {
        connectRef.current({ replayEventsSince: record.timestamp });
      }
      return;
    }

    const parsed = userMessage(record);
    if (!parsed) return;
    if (!remember(parsed.channel, parsed.id)) return;
    lastAckRef.current.set(parsed.channel, parsed.id);
    publish(parsed.message, parsed.channel);
  }, []);

  const failStream = useCallback((source: EventSource) => {
    if (sourceRef.current !== source) return;
    sourceRef.current = null;
    connectedKeyRef.current = null;
    source.close();
    clearTimer(pingTimerRef);
    if (!mountedRef.current) return;

    attemptsRef.current += 1;
    if (attemptsRef.current > maxReconnectAttempts) {
      setStatus("error");
      return;
    }

    setStatus("disconnected");
    clearTimer(reconnectTimerRef);
    const wait = reconnectWaitMs(attemptsRef.current);
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      connectRef.current();
    }, wait);
  }, [maxReconnectAttempts]);

  const connect = useCallback((opts?: { replayEventsSince?: number }) => {
    const channels = Array.from(neededChannels());
    if (channels.length === 0 || !mountedRef.current) return;

    const replayEventsSince =
      opts?.replayEventsSince ?? replaySinceRef.current ?? Date.now();
    replaySinceRef.current = replayEventsSince;
    stopSource();
    setStatus("connecting");

    const query = [
      ...channels.map((channel) => `channel=${encodeURIComponent(channel)}`),
      ...channels.map((channel) => {
        const lastAck = lastAckRef.current.get(channel) ?? String(replayEventsSince);
        return `last_ack_${encodeURIComponent(channel)}=${encodeURIComponent(lastAck)}`;
      }),
    ].join("&");

    let source: EventSource;
    try {
      source = new EventSource(`${url}?${query}`, { withCredentials });
    } catch {
      if (mountedRef.current) setStatus("error");
      return;
    }

    sourceRef.current = source;
    connectedKeyRef.current = channelsKey(channels);

    source.onopen = () => {
      if (sourceRef.current !== source) return;
      attemptsRef.current = 0;
      setStatus("connected");
      armPing();
    };

    source.onmessage = (event) => {
      if (sourceRef.current !== source) return;
      armPing();
      try {
        const payload: unknown = JSON.parse(event.data);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
        onPayload(payload as Record<string, unknown>);
      } catch {
        // A frame that is not JSON is ignored. The stream stays open.
      }
    };

    source.onerror = () => {
      failStream(source);
    };
  }, [url, withCredentials, failStream, onPayload]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const scheduleConnect = useCallback(() => {
    clearTimer(debounceTimerRef);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      const source = sourceRef.current;
      const channels = new Set<string>();
      for (const sub of subsRef.current.values()) {
        for (const channel of sub.channels) channels.add(channel);
      }
      const sameChannels =
        source !== null &&
        source.readyState !== EventSource.CLOSED &&
        connectedKeyRef.current === channelsKey(channels);
      if (!sameChannels) connectRef.current();
    }, CHANNEL_DEBOUNCE_MS);
  }, []);

  const register = useCallback(
    (id: string, channels: string[], cb: (msg: Incoming) => void) => {
      subsRef.current.set(id, { channels: new Set(channels), cb });
      scheduleConnect();
    },
    [scheduleConnect],
  );

  const unregister = useCallback(
    (id: string) => {
      const previous = Array.from(subsRef.current.get(id)?.channels ?? []);
      subsRef.current.delete(id);
      const needed = new Set<string>();
      for (const sub of subsRef.current.values()) {
        for (const channel of sub.channels) needed.add(channel);
      }
      for (const channel of previous) {
        if (needed.has(channel)) continue;
        lastAckRef.current.delete(channel);
        deliveredRef.current.delete(channel);
      }
      if (subsRef.current.size === 0) {
        clearTimer(debounceTimerRef);
        const source = sourceRef.current;
        sourceRef.current = null;
        connectedKeyRef.current = null;
        clearTimer(reconnectTimerRef);
        clearTimer(pingTimerRef);
        source?.close();
        attemptsRef.current = 0;
        setStatus("disconnected");
        return;
      }
      scheduleConnect();
    },
    [scheduleConnect],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer(debounceTimerRef);
      const source = sourceRef.current;
      sourceRef.current = null;
      clearTimer(reconnectTimerRef);
      clearTimer(pingTimerRef);
      source?.close();
    };
  }, []);

  const api = useMemo<RealtimeApi>(
    () => ({ status, register, unregister }),
    [status, register, unregister],
  );

  return <RealtimeContext.Provider value={api}>{children}</RealtimeContext.Provider>;
}
