import { useCallback, useEffect, useRef, useState } from 'react';
import { WsClient, type CloseInfo, type ConnectionStatus } from './ws-client';
import { wsUrl } from './ws-url';

export interface LogEntry {
  id: number;
  direction: 'in' | 'out' | 'system';
  text: string;
  at: string;
}

const MAX_LOG = 20;

/**
 * Bridges WsClient (plain TS) to React.
 *
 * Lesson 01 uses useState because traffic is ~1 msg/s. This does NOT scale:
 * one setState per message would re-render on every frame at 1000 msg/s.
 * Lesson 07 moves this into an external store with selective subscriptions.
 */
export function useConnection() {
  const clientRef = useRef<WsClient | null>(null);
  const nextId = useRef(0);
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [lastClose, setLastClose] = useState<CloseInfo | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [serverTime, setServerTime] = useState<string | null>(null);
  const [received, setReceived] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);

  const append = useCallback((direction: LogEntry['direction'], text: string) => {
    const entry = { id: nextId.current++, direction, text, at: new Date().toLocaleTimeString() };
    setLog((prev) => [entry, ...prev].slice(0, MAX_LOG));
  }, []);

  useEffect(() => {
    const client = new WsClient(wsUrl());
    clientRef.current = client;

    const offStatus = client.onStatus((next, close) => {
      setStatus(next);
      setLastClose(close);
      if (next === 'closed' && close) {
        append('system', `closed code=${close.code} clean=${close.wasClean} ${close.reason}`);
      } else {
        append('system', next);
      }
    });

    const offMessage = client.onMessage((message) => {
      setReceived((n) => n + 1);
      switch (message.event) {
        case 'welcome':
          setClientId((message.data as { clientId: string }).clientId);
          append('in', `welcome ${JSON.stringify(message.data)}`);
          break;
        case 'server-time':
          // Not logged: 1 frame/s would flood the log. Shown in its own field instead.
          setServerTime(message.data as string);
          break;
        default:
          append('in', `${message.event} ${JSON.stringify(message.data)}`);
      }
    });

    client.connect();

    // Cleanup runs on unmount AND in StrictMode's dev double-mount.
    // Without it every mount would leave an orphan socket open.
    return () => {
      offStatus();
      offMessage();
      client.close(1000, 'component unmounted');
      clientRef.current = null;
    };
  }, [append]);

  const connect = useCallback(() => clientRef.current?.connect(), []);
  const disconnect = useCallback(
    () => clientRef.current?.close(1000, 'user clicked disconnect'),
    [],
  );
  const sendEcho = useCallback(
    (text: string) => {
      try {
        clientRef.current?.send('echo', text);
        append('out', `echo "${text}"`);
      } catch (err) {
        append('system', err instanceof Error ? err.message : String(err));
      }
    },
    [append],
  );

  return { status, lastClose, clientId, serverTime, received, log, connect, disconnect, sendEcho };
}
