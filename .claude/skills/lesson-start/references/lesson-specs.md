# Lesson specs (detail)

## 01 Native WebSocket

- Monorepo foundation is already done (setup commit): shared/api/web, lint, Vitest, `GET /api/health`.
- Add `@nestjs/platform-ws` + `@nestjs/websockets`, a WS gateway, and the Vite `/ws` proxy.
- Minimal WS connect, ping/echo, connection status shown in the UI. No Postgres yet.

## 02 Message protocol

- `{ type, seq, timestamp, payload }` envelope; discriminated unions in `packages/shared`.
- Server→client events and client→server commands (subscribe/unsubscribe, debug controls).
- Boundary validation and parse errors handled explicitly.

## 03 Mock market data

- `MarketDataProvider` interface + `MockMarketDataProvider` (random walk, bid/ask/spread, trades, book).
- BTCUSDT/ETHUSDT/SOLUSDT. Runtime-configurable rate 1/10/100/500/1000 msg/s.
- Generator separate from gateway/publisher.

## 04 Reconnection

- State machine DISCONNECTED → CONNECTING → CONNECTED → DISCONNECTED → RECONNECTING → RESYNCING → CONNECTED.
- Exponential backoff + jitter, heartbeat ping/pong, cleanup, reconnect count.
- Debug controls: Disconnect, Reconnect, Simulate Network Failure.

## 05 Sequence + replay

- Server seq per stream + ring buffer of recent events.
- Client gap detection ("Expected 103, Received 104, GAP DETECTED"), duplicate protection.
- Recovery: replay request when within buffer, otherwise snapshot resync.
- Debug controls: Drop Messages, Delay Messages.

## 06 REST snapshot + WS incremental

- Postgres via docker compose, Prisma schema + migrations.
- `GET /market/snapshot`, `GET /orders`. Snapshot carries the seq to resume from; buffer WS events until the snapshot arrives, then apply events with seq > snapshot seq.
- Explain why WebSocket does not replace REST.

## 07 External store

- Zustand stores with selectors + one hand-written store consumed via `useSyncExternalStore`.
- Transport → processing → store. No setState per message.

## 08 Server-driven UI (intentionally small)

- Schema `{ component, props }`, registry (`metric-card`, `order-book`, `trade-table`, `chart`), schema validation, safe fallback.
- Doc explains: what SDUI is, why it's useful, why arbitrary HTML is unsafe, validation, registry, limitations.

## 09 High-frequency processing

- Batching, coalescing, throttling. The four-frequency model made visible in the debug panel (received / processed / coalesced / state updates / renders / rate / FPS).

## 10 Rendering performance

- Selective subscriptions, virtualization for large lists, memoization only where measured. Doc covers the trade-offs.

## 11 requestAnimationFrame

- Canvas trading chart driven by rAF reading the latest store state.
- Doc covers: what rAF does, CSS animation vs rAF, frame rate, frame budget, avoiding per-frame work.

## 12 Cursor pagination

- `GET /transactions?limit=50&cursor=...` → `{ data, nextCursor, hasMore }`, stable `(createdAt, id)` cursor.
- Infinite scroll + live `TRANSACTION_CREATED` merge; handle ordering + duplicates.
- Doc states clearly: cursor pagination = historical query (REST); WebSocket = live events.

## 13 Socket.IO comparison

- Small isolated demo + doc: framing, rooms, acks, auto-reconnect, fallbacks, cost.

## 14 Production considerations

- Observability, security (WS auth/origin, rate limits, input validation), scaling (fan-out, sticky sessions, pub/sub), final architecture review.

## 15 Testing real-time

- Three layers: unit (hand-written frames, fake timers), component (real Socket.IO server, test-scripted), integration (real Nest app, seeded mock provider).
- Mock data sources (REST, rAF, randomness), never the network library. Everything random is seeded.
- Convergence test: full client pipeline under seeded drop/delay; final state equals server truth, every trade counted once; assert the faults really happened.
- Flaky-test hygiene: `eventually()` for things that will happen, fixed sleep only for negative proof; listener-leak test across reconnects.
