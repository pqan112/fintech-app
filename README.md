# Fintech Realtime Lab

Learning project: a crypto trading dashboard used to study real-time web architecture (native WebSocket, sequencing and replay, external stores, rendering performance, requestAnimationFrame). All market data is simulated in mock mode.

## Structure

```text
apps/web         React + Vite (http://localhost:5173)
apps/api         NestJS (http://localhost:4000/api)
packages/shared  contracts shared by web and api
docs/            PLAN.md, lessons/ (per lesson), fintech/ (per topic)
```

## Architecture

```text
apps/web (React + Vite)
  components ← selectors ← Zustand stores ← rAF/throttled flush
  StreamSync (seq, gap, RESYNC, REST snapshot) ← ConnectionManager (backoff, heartbeat) ← WsClient (zod)
        │ WebSocket /ws                         │ REST /api (snapshot, orders, transactions, metrics)
apps/api (NestJS)
  ws-adapter (Origin, maxPayload) → RealtimeGateway (rate limit → zod) → CommandHandler
  MockMarketDataProvider → MarketEventPublisher (seq + ring buffer) → ClientConnection (slow consumer)
  OrdersService / TransactionsService → PostgreSQL (Prisma)
  ServerMetrics: GET /api/metrics, GET /api/health, GET /api/health/ready
packages/shared  zod contracts (WebSocket events, commands, REST responses)
```

Full review and what production would still need: [docs/fintech/11-production-considerations.md](docs/fintech/11-production-considerations.md).

## Requirements

- Node >= 24, pnpm 12
- Docker (PostgreSQL, from Lesson 06)

## Scripts

```bash
pnpm install
pnpm dev          # shared (watch) + api + web
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```
