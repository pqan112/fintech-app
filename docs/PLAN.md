# PLAN — tiến độ học

Mở file này đầu mỗi buổi học để biết: đã làm gì, đang ở đâu, làm gì tiếp.
Cập nhật mỗi khi xong một lesson (skill `lesson-finish`).

## Trạng thái hiện tại

- **Lesson đang làm:** — (02 xong, chờ commit)
- **Lesson tiếp theo:** 03 — Mock market-data engine + live price
- **Chạy app:** `pnpm dev` → web http://localhost:5173, api http://localhost:4000/api, ws ws://localhost:4000/ws

## Roadmap

| #   | Lesson                                                         | Trạng thái           | Doc                                           | Commit    |
| --- | -------------------------------------------------------------- | -------------------- | --------------------------------------------- | --------- |
| 00  | Setup: monorepo, tooling, rules/skills, graphify, memory graph | ✅ done              | —                                             | `707fe88` |
| 01  | Native WebSocket cơ bản                                        | ✅ done              | [01-websocket-basics](01-websocket-basics.md) | `3546612` |
| 02  | Typed message protocol + market events                         | ✅ done (chờ commit) | [02-message-protocol](02-message-protocol.md) | —         |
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

### 2026-12-01 — Lesson 02

**Đã làm**

- `packages/shared/src/protocol/`: zod schema cho envelope `{ type, seq, timestamp, payload }`, `ServerEvent` (8 type) và `ClientCommand` (SUBSCRIBE / UNSUBSCRIBE / ECHO), `parseServerEvent` / `parseClientCommand` trả `ParseResult`, `assertNever`.
- Api: `createWsAdapter` (mọi frame → `RAW_FRAME`), gateway chỉ làm boundary, `CommandHandler`, `ClientConnection` (envelope + seq), `ConnectionRegistry`, `StubMarketFeed` tạm (1 tick/s).
- Web: `WsClient.onEvent` / `onInvalidFrame` / `send(ClientCommand)`, `useConnection` dùng switch exhaustive, panel có bảng market + 3 nút gửi frame xấu.
- Test: shared 19, api 10 (9 test WebSocket thật, mọi frame server gửi đều qua parser dùng chung), web 9.
- Ngoài lesson (user yêu cầu): husky + lint-staged. `pre-commit` chạy prettier cho file đã stage, rồi `graphify update .` (graphify lỗi thì chặn commit).

**Quyết định quan trọng**

- zod 4 (user chọn) thay cho type guard viết tay: type = `z.infer`, một nguồn sự thật.
- Tự dispatch command: Nest `WsAdapter` giữ transport (maxPayload, backpressure), app giữ protocol (validate, ERROR, switch exhaustive).
- `seq` theo từng connection, chỉ gán trong `ClientConnection.send`. Lesson 05 xem lại.
- Event server → client dùng `z.object` (lenient) để giữ tương thích về sau.
- Pre-commit **không** `git add graphify-out/`, vì thư mục bị git-ignore: `git add` sẽ exit 1 và chặn mọi commit.
- Husky đặt `core.hooksPath`, nên các hook graphify cũ trong `.git/hooks` (post-commit/checkout/merge/rewrite) không chạy nữa. Graph được cập nhật ở pre-commit.

**Câu hỏi của user trong buổi học**

- Validation dùng gì? → zod (xem "Q: Vì sao dùng zod?" trong doc 02).
- App fintech lớn route message thế nào? → protocol riêng, validate ở edge, route tường minh (xem "Q: App fintech lớn route message thế nào?" trong doc 02).

**Chưa làm / để sau**

- Mock engine thật + rate control (Lesson 03) thay `StubMarketFeed`.
- Seq theo stream + replay (Lesson 05). Store thay `useState` (Lesson 07).
- Graph không tự rebuild khi checkout/merge nữa. Có thể thêm `.husky/post-checkout` / `post-merge` nếu cần.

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

1. Đọc mục "Things I should remember" trong [02-message-protocol](02-message-protocol.md).
2. Làm bài tập 2 và 4 trong doc 02 (3 nút frame xấu; thêm `PING` mà không có `case` rồi đọc lỗi `assertNever`).
3. Trả lời câu interview 2, 3, 4 của doc 02 mà không nhìn doc.
