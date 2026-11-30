---
paths:
  - 'apps/api/**'
  - 'prisma/**'
---

# Backend rules (apps/api)

## Mock market data (primary mode)

- Generate realistic simulated data for BTCUSDT, ETHUSDT and SOLUSDT.
- Simulate:
  - price updates
  - order book updates
  - trade events
  - order events
  - transaction events
- Configurable rate at runtime: 1, 10, 100, 500 and 1000 msg/s.
- Must work with no external API.
- Hide the generator behind a `MarketDataProvider` interface. Implementations: `MockMarketDataProvider` and `RealMarketDataProvider` (optional, later, never required).
- Generation is separate from the WebSocket transport (the gateway only publishes).

## Domain (simplified)

Domain concepts:

- symbol, price, bid, ask, spread, volume
- order, order status, trade
- portfolio, balance, transaction

No real settlement, no real trading, no money transfer.

## Persistence

- Prisma + PostgreSQL (Docker), introduced in Lesson 06.
- Cursor pagination response shape: `{ data, nextCursor, hasMore }`. Use a stable sort key, e.g. `(createdAt, id)`.
