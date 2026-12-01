# Fintech Realtime Lab

Learning project: a crypto trading dashboard used to study real-time web architecture (native WebSocket, sequencing and replay, external stores, rendering performance, requestAnimationFrame). All market data is simulated in mock mode.

## Structure

```text
apps/web         React + Vite (http://localhost:5173)
apps/api         NestJS (http://localhost:4000/api)
packages/shared  contracts shared by web and api
docs/            PLAN.md, lessons/ (per lesson), fintech/ (per topic)
```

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
