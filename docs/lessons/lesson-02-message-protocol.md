# Lesson 02 — Typed message protocol + market events

- **Commit:** `c56ac99`
- **Kiến thức:** [fintech/02-message-protocol](../fintech/02-message-protocol.md)

## Mục tiêu

Mọi frame đều có envelope `{ type, seq, timestamp, payload }`, được validate ở boundary, và route bằng discriminated union.

## Đã làm

- `packages/shared/src/protocol/`: zod schema, `ServerEvent` / `ClientCommand`, `parseServerEvent` / `parseClientCommand` trả `ParseResult`, `assertNever`.
- Api: `createWsAdapter` (mọi frame thành `RAW_FRAME`), gateway chỉ làm boundary, `CommandHandler`, `ClientConnection` (envelope + seq), `ConnectionRegistry`, `StubMarketFeed` tạm thời.
- Web: `WsClient.onEvent` / `onInvalidFrame`, switch exhaustive, 3 nút gửi frame xấu.
- Ngoài lesson: husky + lint-staged pre-commit (prettier + `graphify update .`).

## Quyết định

- zod 4: type = `z.infer`, một nguồn sự thật.
- Tự dispatch command: `WsAdapter` giữ transport, app giữ protocol.
- `seq` theo từng connection, chỉ gán trong `ClientConnection.send`.
- Event server → client dùng `z.object` (lenient) để giữ tương thích về sau.

## Test

Shared 19, api 10, web 9.

## Quan sát

Tick một symbol để thấy `SUBSCRIBED` và giá nhảy. Bấm 3 nút frame xấu để thấy 3 `ERROR` có `requestId`.
