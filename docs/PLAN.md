# PLAN — tiến độ học

Mở file này đầu mỗi buổi học để biết: đã làm gì, đang ở đâu, làm gì tiếp.
Cập nhật mỗi khi xong một lesson (skill `lesson-finish`).

## Trạng thái hiện tại

- **Lesson đang làm:** —
- **Lesson tiếp theo:** 02 — Typed WebSocket message protocol + market events
- **Chạy app:** `pnpm dev` → web http://localhost:5173, api http://localhost:4000/api, ws ws://localhost:4000/ws

## Roadmap

| #   | Lesson                                                         | Trạng thái           | Doc                                           | Commit    |
| --- | -------------------------------------------------------------- | -------------------- | --------------------------------------------- | --------- |
| 00  | Setup: monorepo, tooling, rules/skills, graphify, memory graph | ✅ done              | —                                             | `707fe88` |
| 01  | Native WebSocket cơ bản                                        | ✅ done (chờ commit) | [01-websocket-basics](01-websocket-basics.md) | —         |
| 02  | Typed message protocol + market events                         | ⬜ todo              | 02-message-protocol                           |           |
| 03  | Mock market-data engine + live price                           | ⬜ todo              | 07-websocket-performance, 02                  |           |
| 04  | Connection lifecycle + reconnect + backoff + jitter            | ⬜ todo              | 03-reconnection                               |           |
| 05  | Sequence numbers + gap detection + replay                      | ⬜ todo              | 04-sequence-and-replay                        |           |
| 06  | REST snapshot + WS incremental (Postgres + Prisma)             | ⬜ todo              | 05-rest-websocket-sync                        |           |
| 07  | Zustand + external store + useSyncExternalStore                | ⬜ todo              | 08-react-external-store                       |           |
| 08  | Server-driven UI                                               | ⬜ todo              | 06-dynamic-ui                                 |           |
| 09  | High-frequency: batching/coalescing/throttling                 | ⬜ todo              | 07-websocket-performance                      |           |
| 10  | Rendering perf + selective subscriptions + virtualization      | ⬜ todo              | 08-react-external-store                       |           |
| 11  | requestAnimationFrame + chart                                  | ⬜ todo              | 09-request-animation-frame                    |           |
| 12  | Cursor pagination + infinite scroll                            | ⬜ todo              | 10-cursor-pagination                          |           |
| 13  | Socket.IO comparison                                           | ⬜ todo              | 11-production-considerations                  |           |
| 14  | Production considerations + final review                       | ⬜ todo              | 11-production-considerations                  |           |

## Nhật ký

### 2026-11-30 — Setup + Lesson 01

**Đã làm**

- Setup: pnpm monorepo (`apps/api` NestJS 12, `apps/web` Vite 8 + React 19, `packages/shared`), ESLint, Prettier, Vitest, `GET /api/health`.
- Lesson 01: `RealtimeGateway` (welcome, echo, server-time push 1 s), `WsClient` (wrapper quanh native WebSocket), `useConnection`, `ConnectionPanel`, Vite proxy `/ws`.
- Test: api 5 test (có 4 test tích hợp WebSocket thật), web 9 test cho `WsClient`.

**Quyết định quan trọng**

- Vitest cho cả api (Nest 12 chỉ có ESM, Jest khó chạy) và `unplugin-swc` để có decorator metadata.
- TypeScript `~6.0` vì typescript-eslint chưa hỗ trợ TS 7.
- Api chạy ở cổng 4000 vì cổng 3000 đang bị app khác trên máy chiếm.
- Lesson 01 tạm dùng format `{ event, data }` theo `WsAdapter` của Nest. Lesson 02 sẽ thay.
- `useState` cho từng message là nợ kỹ thuật có chủ ý, trả ở Lesson 07.

**Câu hỏi / cần ôn lại**

- Polling tốn ở đâu? Xem mục "Polling tốn ở đâu?" trong doc 01.

**Chưa làm / để sau**

- Reconnect (Lesson 04), seq (Lesson 05), store (Lesson 07).
- Memory-graph MCP: cần restart Claude Code để nạp. Chưa ghi entity nào.

## Ôn lại nhanh trước buổi sau

1. Đọc mục "Things I should remember" trong [01-websocket-basics](01-websocket-basics.md).
2. Làm bài tập 1–3 trong doc 01 (DevTools WS, Disconnect, tắt api để thấy 1006).
3. Trả lời các câu interview 1–4 mà không nhìn doc.
