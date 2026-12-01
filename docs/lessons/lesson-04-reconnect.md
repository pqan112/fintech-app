# Lesson 04 — Connection lifecycle + reconnect + backoff + jitter

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/03-reconnection](../fintech/03-reconnection.md)

## Mục tiêu

Client tự phát hiện mất kết nối (kể cả half-open), tự nối lại bằng exponential backoff + jitter, rồi khôi phục subscription trước khi coi là live. Trạng thái kết nối là một state machine tường minh, nhìn thấy được trên UI.

## Đã làm

- Shared: command `PING`, `DEBUG_DROP_CONNECTION`; event `PONG { requestId }`.
- Api:
  - `ClientConnection.heartbeat()` / `terminate()` (ws ping native, dọn client chết);
  - gateway chạy heartbeat mỗi `SERVER_HEARTBEAT_MS` (10 s);
  - `CommandHandler`: PING → PONG, DEBUG_DROP_CONNECTION → `terminate()` (client nhận 1006).
- Web:
  - `realtime/backoff.ts`: `backoffCeiling`, `backoffDelay` (full jitter);
  - `realtime/connection-manager.ts`: state machine 5 trạng thái, retry timer, heartbeat PING/PONG, RESYNCING, `dispose()`;
  - `WsClient.close()` báo `closed` ngay, không chờ close event; `ConnectionStatus` đổi tên thành `SocketStatus`;
  - `useConnection` dùng `ConnectionManager`. Panel có: badge trạng thái, reconnects, failed attempts, next retry, RTT, nhãn "stale", và các nút Reconnect / Simulate Network Failure / Freeze (half-open);
  - `realtime/testing/fake-websocket.ts`: fake socket dùng chung cho các test.

## Quyết định

- `ConnectionManager` tách khỏi `WsClient`: transport (một socket) tách khỏi chính sách (khi nào mở socket).
- Full jitter, base 500 ms, cap 30 s, PING mỗi 5 s, pongTimeout 3 s (bạn giữ mặc định).
- Hai tầng heartbeat. Client gửi PING tầng app, vì browser không gửi được ping frame. Server dùng ws ping native để dọn client "ma".
- Reset `attempt` khi PONG đầu tiên về, không reset khi socket `open`. Server crash-loop (accept rồi chết ngay) sẽ không reset backoff liên tục.
- Disconnect chủ động thì không reconnect: `closeOnPurpose()` bật cờ trong lúc đóng.
- RESYNCING hiện chỉ gửi lại SUBSCRIBE cho các symbol user muốn (`desired`). Replay theo seq để Lesson 05, snapshot REST để Lesson 06.
- Thêm nút Freeze (bạn đồng ý): không có nó, trên máy local gần như không thấy heartbeat làm việc.

## Pitfall

- Chờ close event sau `socket.close()` trên kết nối half-open có thể mất rất lâu. Vì vậy `WsClient.close()` detach handler và báo `closed` ngay.
- Gọi `setState` đồng bộ trong `useEffect` bị lint `react-hooks/set-state-in-effect` chặn. Snapshot ban đầu lấy từ `INITIAL_SNAPSHOT`.

## Test

- shared 23: thêm parse PING / DEBUG_DROP_CONNECTION / PONG.
- api 41:
  - `client-connection.spec.ts`: heartbeat có ping, giữ peer trả lời, terminate peer lỡ một pong;
  - gateway: PING→PONG, DEBUG_DROP_CONNECTION → close 1006.
- web 25:
  - `backoff.test.ts`: tăng gấp đôi, cap, jitter, phân tán 1000 client;
  - `connection-manager.test.ts` (`vi.useFakeTimers`): backoff 250/500/1000/2000, không retry sớm 1 ms, reconnectCount, reset attempt sau PONG, Disconnect không retry, Reconnect bỏ qua chờ, heartbeat timeout, RTT, freeze, RESYNCING, `dispose()` không để lại timer.
- Smoke qua Vite proxy với api thật: `PONG p1 rtt 2 ms`, rồi `close 1006 wasClean false`.

## Quan sát

`pnpm dev` → http://localhost:5173

1. Tick BTCUSDT, bấm **Simulate Network Failure**. Badge chuyển RECONNECTING, log ghi `socket closed code=1006` và `retry in N ms`. Sau đó RESYNCING → CONNECTED, BTCUSDT tự được subscribe lại, `reconnects` +1.
2. Tắt api (Ctrl+C trong terminal api, hoặc dừng `pnpm dev` rồi chỉ chạy web). `failed attempts` tăng, `next retry` tăng gần gấp đôi mỗi lần nhưng ngẫu nhiên. Bật lại thì kết nối trong lần retry kế tiếp.
3. Bấm **Freeze**. Giá ngừng chạy nhưng badge vẫn CONNECTED + FROZEN. Trong tối đa ~8 s (5 s chờ PING + 3 s timeout), log ghi `code=4000 heartbeat timeout`, rồi tự reconnect.
4. **Disconnect** → không bao giờ tự nối lại. **Reconnect** → nối ngay, không chờ backoff.
5. Khi không CONNECTED, bảng Market hiện "stale".

## Câu hỏi trong buổi

(không có)
