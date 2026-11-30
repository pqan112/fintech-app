---
paths:
  - 'apps/web/**'
---

# Frontend rules (apps/web)

## State architecture

```text
WebSocket → message processing → external store → selective subscriptions → components
```

- Never `socket.onmessage = () => setState(...)` per high-frequency message.
- Use Zustand with selectors. Use `useSyncExternalStore` directly where it teaches something (a custom store).
- Each component subscribes only to the data it needs (price → price, order book → order book, portfolio → portfolio). Explain why this reduces renders.

## Performance techniques (each must be demonstrated and explained)

- **Batching**: group incoming updates per tick or frame.
- **Coalescing**: keep only the latest state per entity per UI cycle (BTC 90000, 90001, 90002, 90003 → 90003).
- **Throttling**: cap how often expensive UI work runs.
- **Selective subscriptions**: only affected components re-render.
- **Virtualization**: for large tables and lists.
- **Memoization**: `memo`, `useMemo` and `useCallback` only where the benefit is measurable or explainable. Never everywhere. Document the trade-offs.

## requestAnimationFrame

Flow: WS → high-frequency data → latest/aggregated state → rAF → canvas draw → paint.

- Chart is custom Canvas + rAF, read from the store outside React render.
- Do no unnecessary work per frame. Respect the frame budget (~16.7 ms at 60 fps).
- Do not use rAF just because it exists. Use CSS animation for simple, declarative transitions.

## Server-driven UI (keep small)

- Server sends a controlled schema: `{ component, props }`.
- A component registry maps names to components (`metric-card`, `order-book`, `trade-table`, `chart`).
- Validate the schema. Unknown components render a safe fallback.
- **Never** render arbitrary HTML or execute code from the server.
