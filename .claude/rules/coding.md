# Coding rules

- TypeScript strict mode everywhere.
- Prefer explicit domain types.
- Use discriminated unions for WebSocket events. No stringly-typed logic scattered through the app.
- Keep business logic out of React components.
- Keep WebSocket transport logic separate from application state.
- Keep mock market-data generation separate from WebSocket transport.
- Keep REST API clients separate from UI components.
- Clear naming. Avoid giant files. Avoid premature abstractions.
- Do not duplicate business logic between frontend and backend unnecessarily. Shared contracts go in `packages/shared`.
- Do not add dependencies unless they solve a real problem.

## Repository layout

```text
apps/
  web/        React + Vite
  api/        NestJS
packages/
  shared/     WebSocket event contracts + shared domain types
docs/         PLAN.md, lessons/ (one per lesson), fintech/ (topic knowledge)
```

Keep the monorepo simple. Do not create unnecessary packages.

## Scripts

Root must provide: `pnpm dev`, `pnpm test`, `pnpm lint`, `pnpm typecheck`.

## Module system

All packages are ESM (`"type": "module"`). Nest 12 is ESM-only.

- `packages/shared` exposes a `source` export condition, so Vite (web) imports the TS source directly.
- The api resolves `dist/`, so shared must be built first. Root `dev`, `test` and `typecheck` do this.
- In api and shared, relative imports need the `.js` extension (`nodenext`).

## Testing focus

Test what has learning value:

- WebSocket message handling
- reconnect logic
- sequence gap detection
- state/store behavior
- API pagination
- important backend services
