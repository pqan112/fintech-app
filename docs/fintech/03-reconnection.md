# Reconnection: connection lifecycle, backoff, jitter, heartbeat

> Lesson 04 viết toàn bộ doc này. Phần khôi phục dữ liệu sau reconnect (replay theo seq) nằm ở [04-sequence-and-replay](04-sequence-and-replay.md) (Lesson 05).

## Thuật ngữ (đọc trước)

RTT, close code, ping/pong được giải thích trong [01-websocket-basics](01-websocket-basics.md).

- **Lifecycle (vòng đời)**: các giai đoạn một kết nối đi qua: mở, sống, chết, mở lại.
- **State machine (máy trạng thái)**: một tập trạng thái cố định và luật chuyển giữa chúng. Mỗi lúc chỉ ở **đúng một** trạng thái. Giống đèn giao thông: xanh → vàng → đỏ, không bao giờ "vừa xanh vừa đỏ".
- **Reconnect**: tự kết nối lại sau khi mất kết nối.
- **Backoff**: chờ một lúc trước khi thử lại, và mỗi lần thất bại thì chờ lâu hơn.
- **Exponential**: tăng theo cấp số nhân, ở đây là gấp đôi: 0.5 s → 1 s → 2 s → 4 s…
- **Cap (trần)**: giới hạn trên. Ở đây thời gian chờ không bao giờ quá 30 s.
- **Jitter (độ lắc ngẫu nhiên)**: thêm ngẫu nhiên vào thời gian chờ, để nhiều client không thử lại cùng một lúc.
  - Ví dụ: 10 000 người mất mạng đúng 10:00:00 vì server restart.
  - Không có jitter: cả 10 000 thử lại đúng 10:00:01, và server vừa sống lại đã sập tiếp.
  - Có jitter: các lần thử rải đều từ 10:00:00 tới 10:00:01, server chịu được.
- **Full / equal / decorrelated jitter**: ba cách tính jitter.
  - Full: chờ `random(0, trần)`.
  - Equal: chờ `nửa trần + random(0, nửa trần)`.
  - Decorrelated: tính theo lần chờ trước.
- **Thundering herd ("đàn trâu chạy")**: rất nhiều client cùng lao vào server tại cùng một thời điểm.
- **Tight loop**: vòng lặp chạy liên tục, không nghỉ, ăn hết CPU.
- **Outage**: khoảng thời gian server hoặc mạng bị chết.
- **Crash-loop**: server khởi động → chết → khởi động lại → chết… liên tục.
- **Heartbeat (nhịp tim)**: tín hiệu gửi định kỳ để chứng minh "tôi còn sống". Ở đây là PING → PONG.
- **Timeout**: hết thời gian chờ mà không có trả lời thì coi là thất bại.
- **Half-open**: một bên vẫn tưởng kết nối còn sống, nhưng thực tế nó đã chết. Socket vẫn báo OPEN mà không còn dữ liệu nào đi qua.
- **NAT**: router (ở nhà, văn phòng, nhà mạng) dịch địa chỉ mạng. Nó hay "quên" kết nối im lặng quá lâu.
- **FIN / RST**: gói TCP báo "tôi đóng kết nối" / "huỷ kết nối ngay". Mất mạng đột ngột thì không gói nào tới cả.
- **Resync (RESYNCING)**: sau khi nối lại, khôi phục những gì server đã quên (ở Lesson 04 là subscription).
- **Stale (cũ, ôi)**: dữ liệu đã ngừng cập nhật, nhưng vẫn đang hiển thị.
- **Close code 4000–4999**: vùng mã đóng dành cho app tự đặt. Repo dùng `4000` = heartbeat timeout.
- **Dispose**: dọn sạch mọi thứ (timer, listener, socket) khi không dùng nữa.
- **Fake timers**: Vitest thay `setTimeout` bằng đồng hồ giả, để test "tua nhanh" 30 giây trong 1 ms.

## What I learned

- Một WebSocket **sẽ** chết. Client phải tự phát hiện, tự nối lại và tự khôi phục state.
- Trạng thái kết nối nên là một **state machine tường minh**, không phải vài boolean rời rạc (`isOpen`, `isRetrying`...).
- **Exponential backoff + jitter** tránh tự DDoS server khi nó vừa sống lại.
- Socket có thể **half-open**: vẫn OPEN nhưng không còn gì đi qua. Chỉ heartbeat mới phát hiện được.
- Reconnect chưa đủ. Phải **resync** state mà server đã quên (subscription), sau này là cả dữ liệu bị lỡ (Lesson 05/06).

## Why this matters in Fintech

- **Giá stale trông như giá live** là lỗi nguy hiểm nhất: user đặt lệnh theo giá đã cũ 30 giây. UI phải nói thật trạng thái (badge + nhãn "stale" trong `ConnectionPanel.tsx`).
- Một sàn có hàng chục nghìn client. Khi server restart, tất cả mất socket **cùng lúc**. Không có jitter, tất cả retry cùng lúc và server sập lần nữa (thundering herd).
- Mobile và laptop đổi mạng, ngủ, vào thang máy liên tục. Mất kết nối là chuyện thường, không phải ngoại lệ.
- User bấm "Disconnect" (hoặc logout) thì client **không được** tự nối lại.

## Core concept

### State machine

```text
DISCONNECTED ──connect()──► CONNECTING ──open──► CONNECTED
     ▲                                              │ socket lost (1006, heartbeat timeout…)
     │ disconnect()                                 ▼
     └──────────────── (any state) ◄──────── RECONNECTING ──wait backoff──► new socket
                                                ▲      │ open
                                      fail ─────┘      ▼
                                                   RESYNCING ──SUBSCRIBED──► CONNECTED
```

| State        | Socket          | App live? | Ý nghĩa                                                |
| ------------ | --------------- | --------- | ------------------------------------------------------ |
| DISCONNECTED | không           | không     | user muốn ngắt, không retry                            |
| CONNECTING   | đang mở         | không     | lần kết nối đầu (hoặc Connect sau Disconnect)          |
| CONNECTED    | open            | **có**    | dữ liệu đáng tin                                       |
| RECONNECTING | không / đang mở | không     | đã mất kết nối ngoài ý muốn; chờ backoff hoặc đang thử |
| RESYNCING    | open            | không     | socket mới đã mở, đang khôi phục state server đã quên  |

RESYNCING tách khỏi CONNECTED vì: socket open **không** có nghĩa là dữ liệu đúng. Subscription cũ đã chết cùng socket cũ.

### Exponential backoff + full jitter

```text
ceiling(n) = min(maxMs, baseMs × 2^n)      500, 1000, 2000, 4000, … 30000
delay(n)   = random(0, ceiling(n))         "full jitter"
```

- **Exponential:** server đang chết nhận ít request hơn theo thời gian.
- **Cap:** sau outage dài, user vẫn nối lại trong tối đa 30 s khi server sống lại.
- **Jitter:** 1000 client ở cùng attempt rải đều trên cửa sổ `[0, ceiling)`, không dồn vào một mili-giây (xem test "spreads many clients" trong `backoff.test.ts`).

Các biến thể jitter khác: _equal jitter_ (`ceiling/2 + random(0, ceiling/2)`, luôn chờ ít nhất nửa ceiling) và _decorrelated jitter_ (dựa trên delay trước). Full jitter đơn giản nhất và tải lên server thấp nhất. Nhược điểm: đôi khi delay gần 0. Chấp nhận được vì ceiling tăng nhanh.

### Heartbeat: hai tầng, hai mục đích

| Tầng      | Ai gửi | Cơ chế                             | Phát hiện gì                      |
| --------- | ------ | ---------------------------------- | --------------------------------- |
| App-level | client | command `PING` → event `PONG`      | server chết / half-open, đo RTT   |
| Protocol  | server | ws ping frame, browser tự trả pong | client "ma", để dọn khỏi registry |

Browser **không có API** gửi ping frame, nên client phải tự làm heartbeat ở tầng app.

### Half-open là gì

TCP không gửi gì khi im lặng. Rút dây mạng, NAT/proxy xoá mapping, laptop ngủ: không bên nào nhận FIN/RST. Socket vẫn `readyState === OPEN` có khi tới hàng chục phút. Chỉ khi **gửi** và chờ trả lời có hạn thời gian mới biết nó đã chết.

## Architecture

```text
React (useConnection)         đọc ConnectionSnapshot, gọi connect/disconnect/reconnectNow/...
   ↑ subscribe(snapshot)  ↑ onEvent
ConnectionManager             state machine · retry timer · PING/PONG timer · desired subscriptions
   ↑ onStatus / onEvent
WsClient                      MỘT socket · parse + validate · không biết retry
   ↕ WebSocket
RealtimeGateway               PING→PONG · ws ping mỗi 10 s · DEBUG_DROP_CONNECTION → terminate()
```

Vì sao tách `ConnectionManager` khỏi `WsClient`:

- `WsClient` = transport, đã có test riêng, giữ nhỏ.
- Chính sách retry thay đổi theo sản phẩm (cap, max attempts, không retry với mã 4401 auth...). Tách ra để đổi chính sách không đụng tới parse/validate.
- Test bằng fake timer + fake socket, không cần server thật.

Phương án không chọn:

- **Thư viện `reconnecting-websocket`:** tiện, nhưng giấu đúng thứ lesson này muốn học. Cũng không biết gì về RESYNCING của app.
- **Socket.IO:** có sẵn reconnect + heartbeat, nhưng dùng protocol riêng. So sánh ở Lesson 13.
- **Retry ngay trong `onclose`** (`onclose = () => connect()`): tight loop khi server chết, không jitter, không phân biệt đóng chủ động.

## Implementation

| File                                                   | Vai trò                                             |
| ------------------------------------------------------ | --------------------------------------------------- |
| `apps/web/src/realtime/backoff.ts`                     | hàm thuần `backoffCeiling`, `backoffDelay`          |
| `apps/web/src/realtime/connection-manager.ts`          | state machine, heartbeat, resync, `dispose()`       |
| `apps/web/src/realtime/ws-client.ts`                   | `close()` báo `closed` ngay (không chờ close event) |
| `apps/web/src/realtime/useConnection.ts`               | nối manager vào React, log chuyển trạng thái        |
| `apps/web/src/features/connection/ConnectionPanel.tsx` | badge, metric, nút debug, nhãn stale                |
| `apps/api/src/realtime/client-connection.ts`           | `heartbeat()`, `terminate()`                        |
| `apps/api/src/realtime/realtime.gateway.ts`            | `SERVER_HEARTBEAT_MS`, `checkHeartbeats()`          |
| `apps/api/src/realtime/command-handler.ts`             | PING → PONG, DEBUG_DROP_CONNECTION                  |
| `packages/shared/src/protocol/*`                       | `PING`, `DEBUG_DROP_CONNECTION`, `PONG`             |

## Important code

Lên lịch retry (`connection-manager.ts`):

```ts
private scheduleReconnect(): void {
  const delay = backoffDelay(this.snapshot.attempt, this.backoff, this.random);
  this.update({
    state: 'RECONNECTING',
    attempt: this.snapshot.attempt + 1,
    nextRetryInMs: delay,
    nextRetryAt: this.now() + delay,
  });
  this.retryTimer = setTimeout(() => {
    this.retryTimer = null;
    this.update({ nextRetryInMs: null, nextRetryAt: null });
    // State stays RECONNECTING while this socket connects. Failure → onClosed → next delay.
    this.client.connect();
  }, delay);
}
```

Phân biệt đóng chủ động và đóng do lỗi. `client.close()` báo `closed` **đồng bộ**, nên một cờ bật trong lúc gọi là đủ:

```ts
private closeOnPurpose(code: number, reason: string): void {
  this.stopHeartbeat();
  this.closingOnPurpose = true;
  try {
    this.client.close(code, reason); // reports 'closed' synchronously
  } finally {
    this.closingOnPurpose = false;
  }
}

private onClosed(close: CloseInfo | null): void {
  this.stopHeartbeat();
  this.resyncRequestId = null;
  this.update({ lastClose: close, frozen: false });
  if (this.closingOnPurpose || this.snapshot.state === 'DISCONNECTED') return;
  this.scheduleReconnect();
}
```

Heartbeat phía client. Không có PONG trong 3 s thì bỏ socket (mã 4000, vùng 4000–4999 dành cho app):

```ts
private sendPing(): void {
  if (this.pendingPing) return;
  const requestId = this.send({ type: 'PING', payload: {} });
  this.pendingPing = { requestId, sentAt: this.now() };
  this.pongTimer = setTimeout(() => {
    this.client.close(HEARTBEAT_TIMEOUT_CODE, 'heartbeat timeout');
  }, this.pongTimeoutMs);
}
```

Heartbeat phía server (`client-connection.ts`):

```ts
heartbeat(): boolean {
  if (this.awaitingPong) {
    this.terminate();
    return false;
  }
  this.awaitingPong = true;
  this.socket.ping();
  return true;
}
```

## Common mistakes

1. **`onclose = () => connect()`**: tight loop hàng trăm lần/giây khi server chết. Test "not yet: no tight loop" trong `connection-manager.test.ts` canh lỗi này.
2. **Backoff không jitter**: mọi client retry cùng lúc sau restart.
3. **Reset backoff khi `open`**: server crash-loop (accept rồi chết ngay) bị đập ở base delay mãi. Ở đây chỉ reset khi PONG về (`onPong`).
4. **Retry sau Disconnect / logout** của user.
5. **Quên clear timer** khi unmount (hoặc StrictMode mount 2 lần): timer cũ mở socket cho component đã chết, ra hai kết nối song song. `dispose()` + test `vi.getTimerCount() === 0`.
6. **Tin `readyState === OPEN`**: half-open vẫn OPEN. Cần heartbeat.
7. **Chờ close event** sau `close()` trên socket half-open: có thể chờ rất lâu. `WsClient.close()` báo `closed` ngay.
8. **Coi "socket open" là "dữ liệu đúng"**: thiếu RESYNCING thì sau reconnect không còn nhận giá (subscription đã mất) mà UI vẫn xanh.
9. **Không hiện trạng thái cho user**: giá đứng im trông như thị trường đứng im.

## Performance considerations

- PING mỗi 5 s cho mỗi client: vài chục byte, không đáng kể. Nhưng 100k client × 0.2 msg/s = 20k msg/s chỉ để heartbeat ở server. Vì vậy server dùng ws ping (rẻ hơn, không qua JSON/zod) với chu kỳ 10 s.
- Interval ngắn phát hiện lỗi nhanh hơn nhưng tốn pin mobile và băng thông. Proxy/load balancer hay cắt kết nối idle sau ~60 s, nên heartbeat < 60 s cũng giữ kết nối sống.
- Server không terminate client chết thì publisher vẫn serialize event cho socket không ai đọc: rò rỉ CPU + memory.
- Cap 30 s là cân bằng: thấp hơn thì tăng tải lúc outage, cao hơn thì user chờ lâu sau khi server đã sống lại.

## Interview questions

1. Vì sao cần jitter? Full jitter khác equal jitter thế nào?
2. Half-open connection là gì? Vì sao `readyState` không phát hiện được?
3. Browser không gửi được ping frame. Bạn làm heartbeat thế nào?
4. Khi nào **không** nên reconnect? (đóng chủ động, mã auth/policy như 1008 / 4401, user logout)
5. Vì sao cần trạng thái RESYNCING riêng thay vì về thẳng CONNECTED?
6. Nên reset bộ đếm backoff lúc nào? Vì sao không reset khi `open`?
7. Server phát hiện client chết bằng cách nào? Nếu không làm thì hậu quả gì?
8. Close code 1000, 1001, 1006, 4000 khác nhau thế nào?

## Things I should remember

- Socket **sẽ** chết. Thiết kế cho việc đó ngay từ đầu.
- State machine tường minh. Mỗi state trả lời: có socket không, dữ liệu có đáng tin không.
- `delay = random(0, min(cap, base × 2^n))`.
- Heartbeat = gửi + chờ có hạn. Không trả lời thì bỏ socket, đừng chờ close event.
- Phân biệt đóng chủ động và đóng do lỗi.
- Reconnect xong phải resync. Lesson 05 thêm replay theo seq, Lesson 06 thêm snapshot REST.
- Dọn mọi timer và listener (`dispose()`).

## Exercises

1. Mở 3 tab. Bấm Simulate Network Failure ở từng tab và so sánh `next retry` của chúng (jitter).
2. Tắt api 1 phút. Ghi lại dãy `next retry` trong log. Nó có chạm 30 000 không?
3. Bấm Freeze. Đo thời gian từ lúc bấm tới `code=4000`. Vì sao nó nằm trong khoảng 3–8 s?
4. Trong `connection-manager.ts`, chuyển `attempt: 0` từ `onPong` sang `onOpen`. Test nào fail? Giải thích kịch bản crash-loop.
5. Xoá `closingOnPurpose` rồi chạy test. Test nào fail và vì sao?
6. Thêm luật: close code `4401` (giả sử là "auth hết hạn") thì về DISCONNECTED, không retry. Viết test trước.
7. (Suy nghĩ) Khi `navigator.onLine === false`, có nên tạm dừng retry không? Event `online` giúp gì?
