---
name: lesson-start
description: Start a lesson of the fintech real-time learning project. Use when the user says "start lesson N", "continue", "next lesson", or "bắt đầu lesson N". Explains concept, architecture, files and plan BEFORE writing code.
---

# lesson-start

1. Recall state: read `docs/PLAN.md` (roadmap + log) and `search_nodes` in the memory-graph MCP (if loaded) for previous lessons and decisions.
   Set "Lesson đang làm" in `docs/PLAN.md` to this lesson.
2. Identify the lesson from the list below. If it is not the next unchecked one, ask the user.
3. Read the lesson spec in `references/lesson-specs.md`.
4. Present the plan **before writing any code**:
   1. Concept
   2. Why it matters (fintech angle)
   3. Architecture (ASCII diagram)
   4. Files that will be created or changed
   5. Step-by-step implementation plan, including the tests
   6. New dependencies + why (only if needed)
5. Wait for the user's go-ahead, then implement ONLY this lesson.
6. When implementation is done, run the `lesson-finish` skill.

## Lesson order

| #   | Lesson                                                                         | Topic doc (`docs/fintech/`)                 |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------- |
| 01  | Basic native WebSocket connection (foundation done in setup)                   | 01-websocket-basics                         |
| 02  | Typed WebSocket message protocol + market events                               | 02-message-protocol                         |
| 03  | Mock market-data engine + real-time price updates                              | 07-websocket-performance (rate control), 02 |
| 04  | Connection lifecycle + reconnect + exponential backoff + jitter                | 03-reconnection                             |
| 05  | Sequence numbers + gap detection + replay/resync                               | 04-sequence-and-replay                      |
| 06  | REST snapshot + WebSocket incremental updates (Postgres + Prisma first appear) | 05-rest-websocket-sync                      |
| 07  | Zustand + external store + useSyncExternalStore                                | 08-react-external-store                     |
| 08  | Dynamic UI / server-driven UI                                                  | 06-dynamic-ui                               |
| 09  | High-frequency data + batching/coalescing/throttling                           | 07-websocket-performance                    |
| 10  | React rendering performance + selective subscriptions + virtualization         | 08-react-external-store                     |
| 11  | requestAnimationFrame + trading-style visualization                            | 09-request-animation-frame                  |
| 12  | Cursor pagination + infinite scroll + REST/WS sync                             | 10-cursor-pagination                        |
| 13  | Socket.IO comparison (small separate demo + doc)                               | 11-production-considerations                |
| 14  | Production considerations + observability + security + final review            | 11-production-considerations                |
| 15  | Testing real-time: test layers, mocks, convergence under faults, flaky tests   | 12-testing-realtime                         |

Each lesson also gets its own `docs/lessons/lesson-NN-<slug>.md` (see `.claude/rules/docs.md`).

Lesson boundaries may be adjusted if a better learning sequence emerges. Never combine unrelated lessons without explaining why.
