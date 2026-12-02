# Architecture

## Frontend data flow

```text
React App
   ↑ selective subscriptions
External store (Zustand / custom useSyncExternalStore store)
   ↑ batched / coalesced updates
Event processing (seq tracking, gap detection, coalescing)
   ↑ parsed + validated messages
Socket.IO client (transport + acks; SocketClient)
```

Then the store feeds Price UI, Order Book, Trades and other views.

## Backend

```text
React Client ── REST ──────► NestJS ──► PostgreSQL
             └─ WebSocket ─► NestJS ──► Market Simulator ──► Event Publisher
```

Market data provider is abstract: `MockMarketDataProvider` (primary), `RealMarketDataProvider` (optional, later).

## REST vs WebSocket

REST is for:

- initial snapshots
- historical data
- transaction history
- cursor pagination
- resynchronization

WebSocket is for:

- real-time events
- market data
- order updates
- live transaction events
- connection state

Client state = REST snapshot + WebSocket incremental updates. WebSocket does NOT replace REST.

Example endpoints: `GET /market/snapshot`, `GET /orders`, `GET /transactions?limit=50&cursor=...`
Example events: `PRICE_UPDATE`, `TRADE_CREATED`, `ORDER_UPDATED`, `TRANSACTION_CREATED`

Cursor pagination is a REST feature for querying historical data. Never describe it as a WebSocket feature.

## Four frequencies (must be observable)

```text
Network frequency → Data processing frequency → State update frequency → Render frequency
```

Example: 1000 WS msg/s → coalesce → 100 updates/s → state → 20 React renders/s → visual updates at frame rate.
The UI must NOT update at the WebSocket frequency.

The debug panel shows:

- messages received, processed, dropped/coalesced
- state updates
- render metrics
- current simulated rate
- connection status
- reconnect count
- FPS

## Target dashboard layout

```text
┌──────────────────────────────────────────────┐
│ Header / Connection / Symbol                 │
├───────────────────────┬──────────────────────┤
│   Trading Chart       │    Order Book        │
├───────────────────────┴──────────────────────┤
│ Recent Trades                                │
├──────────────────────────────────────────────┤
│ Orders / Portfolio                           │
├──────────────────────────────────────────────┤
│ Transaction History                          │
└──────────────────────────────────────────────┘
```
