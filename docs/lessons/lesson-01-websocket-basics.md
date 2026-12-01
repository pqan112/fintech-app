# Lesson 01 — Native WebSocket cơ bản

- **Commit:** `3546612`
- **Kiến thức:** [fintech/01-websocket-basics](../fintech/01-websocket-basics.md)

## Mục tiêu

Mở một kết nối WebSocket native giữa React và NestJS, rồi thấy server **chủ động push** dữ liệu.

## Đã làm

- `RealtimeGateway`: welcome, echo, push server-time mỗi 1 s.
- `WsClient`: wrapper quanh native `WebSocket`. `useConnection` nối nó vào React. `ConnectionPanel` hiển thị.
- Vite proxy `/ws` → api cổng 4000.

## File chính

- `apps/api/src/realtime/realtime.gateway.ts`
- `apps/web/src/realtime/ws-client.ts`, `useConnection.ts`
- `apps/web/src/features/connection/ConnectionPanel.tsx`

## Quyết định

- Vitest cho cả api (Nest 12 chỉ có ESM) + `unplugin-swc` để có decorator metadata.
- Tạm dùng format `{ event, data }` của Nest `WsAdapter`. Lesson 02 thay bằng protocol riêng.
- `useState` cho từng message là nợ có chủ ý, trả ở Lesson 07.

## Test

Api 5 test (4 test tích hợp WebSocket thật), web 9 test cho `WsClient`.

## Quan sát

`pnpm dev` → http://localhost:5173: bấm Connect / Disconnect, gửi echo, server-time nhảy mỗi giây.
