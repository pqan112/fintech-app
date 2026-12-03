# Fintech Realtime Lab

Learning project: a crypto trading dashboard used to study real-time web architecture (WebSocket via Socket.IO, sequencing and replay, external stores, rendering performance, requestAnimationFrame). All market data is simulated in mock mode.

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
  StreamSync (seq, gap, RESYNC, REST snapshot) ← SocketClient (socket.io-client: reconnect, acks; zod)
        │ Socket.IO /ws                         │ REST /api (snapshot, orders, transactions, metrics)
apps/api (NestJS)
  socket-io-adapter (Origin, size limit, heartbeat) → RealtimeGateway (rate limit → zod) → CommandHandler
  MockMarketDataProvider → MarketEventPublisher (seq + ring buffer) → rooms (slow consumers skipped)
  OrdersService / TransactionsService → PostgreSQL (Prisma)
  ServerMetrics: GET /api/metrics, GET /api/health, GET /api/health/ready
packages/shared  zod contracts (pushed events, commands + acks, REST responses)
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
