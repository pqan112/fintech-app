# Migration: native WebSocket → Socket.IO (sau Lesson 14)

- **Commit:** (chờ commit, branch `refactor/socketio`)
- **Kiến thức:** [fintech/11-production-considerations](../fintech/11-production-considerations.md) (phần Socket.IO, Lesson 13)

## Mục tiêu

Đổi transport của app chính sang Socket.IO để thấy bằng số thật: thư viện làm thay được gì, code gọn được bao nhiêu, và phần nào vẫn phải tự làm.

## Đã làm

- **Protocol (`packages/shared`)**
  - Lệnh client → server: mỗi lệnh là một event Socket.IO, gửi kèm **ack**. Trước đây là `{ type, requestId, payload }` và một event trả lời riêng.
  - `COMMANDS` chứa schema zod cho cả payload và reply. Có thêm `parseCommand` và `parseCommandAck`.
  - Bỏ `requestId`, `SUBSCRIBED`, `UNSUBSCRIBED`, `ECHO`, `PONG`, `REPLAY_COMPLETE`, `REPLAY_UNAVAILABLE` và `INVALID_JSON`.
  - Server → client: một event duy nhất là `'event'`, mang envelope `{ type, stream, seq, timestamp, payload }` như cũ.
- **Api**
  - `socket-io-adapter.ts` dùng `IoAdapter`, path `/ws`, `maxHttpBufferSize` 16 KB, `pingInterval` 10 s / `pingTimeout` 5 s, và `allowRequest` để kiểm Origin.
  - Subscription chuyển thành **room**: `io.to(symbol).emit`.
  - Slow consumer: kiểm `conn.writeBuffer` 4 lần mỗi giây. Client chậm bị cho vào room `slow`, và market frame dùng `.except('slow')` để bỏ qua client đó. Quá 5000 packet thì disconnect.
  - Rate limit chạy trong `socket.use`.
- **Web**
  - `SocketClient` thay `WsClient` + `ConnectionManager`.
  - Reconnect, backoff, jitter và heartbeat do socket.io-client lo.
  - Lệnh gửi lúc offline bị từ chối ngay (lỗi `OFFLINE`), không vào send buffer để gửi muộn.
  - `StreamSync` gửi RESYNC bằng ack. Nếu RESYNC timeout thì lấy REST snapshot.
- **Bỏ:** nút Freeze (half-open), nút Invalid JSON, `FakeWebSocket`. Test giờ chạy với server Socket.IO thật.
- **Giữ nguyên:** seq, gap detection, ring buffer replay, REST snapshot, zod, batching, store, chart, pagination.

## Số đo (trước → sau)

|                                                                        | Trước                       | Sau                            |
| ---------------------------------------------------------------------- | --------------------------- | ------------------------------ |
| `.ts/.tsx` trong `apps/web/src`, `apps/api/src`, `packages/shared/src` | 13 202 dòng                 | 12 918 dòng (−284, khoảng −2%) |
| `git diff`                                                             |                             | +1661 / −2169                  |
| Client transport: `ws-client` + `connection-manager` → `socket-client` | 481                         | 338                            |
| Server realtime: adapter, gateway, connection, registry, handler       | 466                         | 556                            |
| Test                                                                   | shared 44, api 124, web 152 | shared 44, api 121, web 141    |

Kết luận trung thực:

- **Client gọn hơn rõ:** không còn backoff, timer heartbeat hay khớp `requestId` bằng tay.
- **Server không gọn hơn.** Phần mới gồm kiểm slow consumer qua `writeBuffer` (field private của engine.io), cổng kiểm `socket.use`, và nhiều comment giải thích.
- **Phần khó nhất (seq, replay, snapshot) không đổi một dòng nào**, vì Socket.IO không làm.

## Quyết định

- Mỗi lệnh một event + ack, vì phù hợp production: mỗi lệnh có timeout riêng và được validate riêng (bạn chọn).
- Tắt `connectionStateRecovery`: seq + RESYNC là cơ chế khôi phục duy nhất.
- Server → client giữ một event `'event'` với envelope có seq, để client có một cửa vào duy nhất để validate và sắp thứ tự.
- Ack được xử lý ngay trong callback, không đợi qua `.then`. Lý do: market frame của room vừa join có thể là packet ngay sau ack, và `StreamSync` phải biết subscription trước khi thấy frame đó.
- Server ngắt client spam bằng `disconnect(true)`. Client Socket.IO không tự nối lại sau kiểu ngắt này, nên người dùng phải bấm Connect.
- Giữ `apps/socketio-demo` (bạn chọn).

## Pitfall (test bắt được)

- **`socket.onAny` chạy TRƯỚC middleware `socket.use`.** Lúc đầu tôi dispatch lệnh bằng `onAny`, và rate limit bị bỏ qua hoàn toàn: 140/150 lệnh spam vẫn được trả lời. Sửa: đăng ký `socket.on(type)` cho từng lệnh; tên event lạ được xử lý trong middleware.
- **Socket.IO gọi listener ở `process.nextTick`.** Kick đồng bộ trong middleware làm mất cả những lệnh hợp lệ đã được nhận trước đó (0 ack). Sửa: `setImmediate(() => kick())`, và verdict `close` chỉ trả về đúng một lần.
- `writeBuffer` là private trong typings của engine.io, nên phải đọc bằng cast. Có test khóa hành vi này.
- Smoke test: client Node mặc định polling rồi upgrade. Đừng đợi event `upgrade` nếu nó đã xảy ra trước đó.

## Test

- shared 44, api 121, web 141, socketio-demo 10. Typecheck, lint, prettier pass. Chạy api + web 3 lần liên tiếp: lần nào cũng pass hết.
- Test mới: `socket-client.test.ts` (server thật) gồm ack, lỗi trong ack, ack sai shape, timeout, **lệnh offline không bao giờ được gửi muộn**, re-SUBSCRIBE sau khi có session mới, server disconnect là dứt hẳn.
- Smoke test trên api build thật: Origin lạ bị từ chối; 292 frame BTC/s và 0 lỗ seq; RESYNC phát lại 60 frame trước khi ack về; event lạ nhận `UNSUPPORTED_TYPE`; `/api/metrics` đếm đúng packet.

## Quan sát

1. `pnpm dev`, mở http://localhost:5173. DevTools → Network → WS → `/ws/?EIO=4&transport=websocket` → Messages. Sẽ thấy `0{…}`, `40`, `42["event",{…}]`, `421["SUBSCRIBE",{…}]`, `431[{"ok":true,…}]`, `2`/`3`.
2. Simulate Network Failure: log hiện `disconnected: transport close` → RECONNECTING → RESYNCING → CONNECTED. Subscription được gửi lại tự động.
3. Spam 200: log hiện `spam results: {"ok":~40,"RATE_LIMITED":1,"TIMEOUT":…}` rồi `disconnected: io server disconnect`. Không tự nối lại, phải bấm Connect.

## Câu hỏi trong buổi

- "Đổi sang Socket.IO để thấy nó giúp gì và code ngắn hơn?" Trả lời bằng bảng số đo ở trên: client ngắn hơn, server không ngắn hơn, phần seq/replay giữ nguyên.
