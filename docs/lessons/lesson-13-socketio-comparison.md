# Lesson 13 — So sánh Socket.IO

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/11-production-considerations](../fintech/11-production-considerations.md) (phần Lesson 13)

## Mục tiêu

Hiểu Socket.IO cho sẵn gì và không cho gì so với WebSocket thuần + protocol tự viết (Lesson 01–06), bằng một demo nhỏ tách riêng và test có số đo: framing, room, ack, auto-reconnect, fallback, chi phí.

## Đã làm

- Package mới `apps/socketio-demo` (cổng 3001), `socket.io` + `socket.io-client` 4.8.4, chạy `.ts` trực tiếp bằng Node 24 type stripping.
- `server.ts`: `createDemoServer` với room theo symbol, `subscribe` / `placeOrder` có ack và validate bằng tay, `slow` không ack, heartbeat 5 s / 3 s, `connectionStateRecovery` tuỳ chọn.
- `raw-frames.ts`: WebSocket thuần tự handshake và in frame, cộng một handshake polling.
- `client.ts`: CLI cho thấy reconnect, join lại room, lỗ tick, lệnh gửi lúc offline.
- `demo.test.ts`: 10 test trên server thật.
- Root: script `pnpm demo:socketio`. ESLint: globals Node cho package mới.

## Quyết định

- Demo dạng CLI + test, không có trang web; có `connectionStateRecovery`; viết vào doc 11, Lesson 14 viết tiếp (bạn đồng ý cả ba mặc định).
- Package riêng, không import `@fintech/shared`: so sánh hai protocol một cách trung thực, app chính không bị đụng.
- Không build: `noEmit` + `allowImportingTsExtensions` + `erasableSyntaxOnly`, Node 24 chạy `.ts`.
- Tick có counter `n` riêng, để chứng minh Socket.IO không báo mất event.
- Raw frames dùng `WebSocket` có sẵn của Node 24, không thêm `ws`.

## Pitfall

- `socket.recovered` của client là `undefined` (không phải `false`) khi server không bật recovery. Test dùng `toBeFalsy()`.
- Trên Windows, dừng task `pnpm server` không dừng tiến trình `node` con, nên cổng 3001 vẫn bị chiếm (`EADDRINUSE`). Phải dừng chính PID `node`.

## Test

- socketio-demo 10 (mới):
  - framing (`0{sid…}`, `40`, `430[…]`, `42["price"…]`), handshake polling;
  - room chỉ nhận symbol của mình;
  - type không validate (`DOGEUSDT` bị server từ chối);
  - ack timeout;
  - rớt mạng thì tự reconnect nhưng là phiên mới và **mất room**;
  - `disconnect()` từ server thì **không** reconnect;
  - **lệnh lúc offline tới muộn ≥ 250 ms**;
  - recovery ngắn phát lại đủ, không lỗ; rớt quá cửa sổ thì có lỗ mà Socket.IO không báo.
- Chạy 3 lần liên tiếp: 10/10 cả ba lần.
- shared 44, api 105, web 152: không đổi. Typecheck, lint, prettier pass.
- Chạy tay: `pnpm frames` in đúng frame thật (có offset recovery `"Q8rICZT"`). Client qua một lần server bị kill rồi bật lại: 4 lần reconnect, `recovered=false`, `placed while OFFLINE: ack, late by 6998 ms`, lệnh offline tới **trước** cả `subscribe` mới.
- Đo: frame giá 183 B (envelope của ta) so với 85 B (Socket.IO); bundle `socket.io.esm.min.js` gzip 13.0 KB.

## Quan sát

1. Terminal 1: `pnpm demo:socketio`.
2. Terminal 2: `pnpm --filter @fintech/socketio-demo frames`: handshake polling, rồi từng frame WebSocket kèm tên.
3. Terminal 2: `pnpm --filter @fintech/socketio-demo client`: `ticks/s=2`, một lệnh mỗi 5 s, `late by 0-4 ms`.
4. Ctrl+C terminal 1, chờ vài giây, chạy lại. Client: `disconnected (transport close), will reconnect`, `reconnect attempt 1..n`, `recovered=false`, `placed while OFFLINE: ack, late by ~7000 ms`, rồi `subscribe ack`.
5. Trình duyệt (tuỳ chọn): một trang dùng Socket.IO bất kỳ, DevTools → Network → WS → Messages sẽ thấy đúng các frame `0`, `40`, `42`, `2`, `3`.

## Câu hỏi trong buổi

- (không có câu hỏi về kiến thức)
