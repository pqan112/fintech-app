# Lesson 01 — WebSocket cơ bản (native)

> Code: `apps/api/src/realtime/`, `apps/web/src/realtime/`, `apps/web/src/features/connection/`

## Thuật ngữ (đọc trước)

### Mạng

- **TCP**: giao thức đảm bảo dữ liệu tới đủ và đúng thứ tự giữa hai máy. Giống một đường ống: mở ống tốn công (bắt tay), mở rồi thì gửi qua lại thoải mái.
- **TLS**: lớp mã hoá chạy trên TCP. `https://` và `wss://` là có TLS. Bắt tay TLS tốn thêm 1–2 RTT.
- **HTTP request/response**: client hỏi một câu, server trả lời một câu, xong. Server không tự lên tiếng trước được.
- **Header**: phần "phong bì" của mỗi request/response HTTP (Cookie, Authorization, User-Agent…). Header bị gửi lại nguyên vẹn mỗi lần, dù dữ liệu thật chỉ vài byte.
- **RTT (round-trip time)**: thời gian một gói tin đi từ client tới server rồi quay về. Localhost ~1 ms, cùng thành phố ~10–30 ms, khác châu lục ~150–300 ms.
- **Latency (độ trễ)**: khoảng thời gian từ lúc sự việc xảy ra tới lúc client thấy nó.
- **Băng thông (bandwidth)**: số byte truyền được mỗi giây.
- **Keep-alive**: giữ kết nối TCP mở để request sau dùng lại, khỏi bắt tay lại.
- **Proxy / load balancer**: máy đứng giữa client và server để chuyển tiếp request. Load balancer chia request cho nhiều server. Trong repo này, Vite dev server là một proxy: browser gọi `:5173/ws`, Vite chuyển tiếp tới api `:4000`.

### WebSocket

- **Socket**: một đầu của kết nối. Trong browser, đó là object `WebSocket`.
- **Polling**: client hỏi lại theo chu kỳ: "có gì mới không?".
- **Long polling**: client hỏi, server giữ request lại cho tới khi có dữ liệu mới mới trả lời, rồi client hỏi lại ngay.
- **SSE (Server-Sent Events)**: server đẩy dữ liệu **một chiều** qua một response HTTP không bao giờ kết thúc. Client không gửi ngược lại qua kênh đó được.
- **Server push**: server tự gửi dữ liệu mà client không cần hỏi.
- **Full-duplex**: hai chiều gửi cùng lúc trên một kết nối, như gọi điện thoại. Ngược lại là bộ đàm: phải chờ tới lượt.
- **Handshake (bắt tay)**: bước hai bên thoả thuận trước khi trao đổi dữ liệu. WebSocket bắt tay bằng một request HTTP có `Upgrade: websocket`, server trả `101 Switching Protocols`.
- **Frame**: một "gói" dữ liệu WebSocket. Frame text/binary chở dữ liệu, ping/pong kiểm tra kết nối còn sống, close dùng để đóng.
- **Ping / pong**: một bên hỏi "còn đó không?", bên kia đáp "còn". Lesson 04 dùng cơ chế này (xem [03-reconnection](03-reconnection.md)).
- **readyState**: trạng thái hiện tại của socket, từ 0 (đang kết nối) tới 3 (đã đóng).
- **Close code**: con số giải thích vì sao kết nối đóng (1000 bình thường, 1006 bất thường…).

### Code (React, Nest)

- **Transport**: tầng chỉ lo chuyển dữ liệu qua lại (mở socket, gửi, nhận), không hiểu dữ liệu nghĩa là gì. Ở đây là `WsClient`.
- **Gateway (Nest)**: class phía server nhận kết nối WebSocket (`RealtimeGateway`). Nó giống controller, nhưng cho WebSocket thay vì HTTP.
- **Adapter**: lớp nối Nest với một thư viện socket cụ thể. `WsAdapter` dùng thư viện `ws`.
- **Listener / unsubscribe**: listener là hàm đăng ký để được gọi khi có sự kiện. Hàm `off…()` trả về dùng để huỷ đăng ký.
- **Mount / unmount**: component xuất hiện / biến mất khỏi màn hình.
- **Cleanup**: hàm mà `useEffect` trả về. React gọi nó khi unmount, để đóng socket và xoá timer.
- **StrictMode**: chế độ dev của React. Nó cố ý mount → unmount → mount lại mỗi component, để lộ ra chỗ thiếu cleanup.
- **Leak (rò rỉ)**: tài nguyên (socket, timer, listener) được mở ra mà không ai đóng lại.
- **Nợ kỹ thuật**: cách làm tạm, biết là chưa tốt, ghi lại để sửa sau.

## What I learned

- WebSocket bắt đầu bằng **một request HTTP** có header `Upgrade: websocket`. Server đồng ý thì trả `101 Switching Protocols`. Từ đó **cùng một kết nối TCP** được giữ mở và dùng cho cả hai chiều.
- Server có thể **tự đẩy dữ liệu** (server push) mà client không cần hỏi. HTTP request/response không làm được điều này.
- Kết nối WebSocket **có trạng thái** (`readyState`) và **có thể chết bất cứ lúc nào**. Mỗi lần đóng có một **close code** giải thích lý do.
- Polling vừa trễ vừa tốn. Mục "Polling tốn ở đâu?" bên dưới giải thích cụ thể.
- Mỗi socket mở ra phải có chỗ đóng lại (cleanup). Trong React, StrictMode sẽ làm lộ ra lỗi này ngay.

## Why this matters in Fintech

- Giá, order book và trạng thái lệnh thay đổi **nhiều lần mỗi giây**. Người dùng ra quyết định mua/bán dựa trên con số trên màn hình. Nếu số đó cũ 500 ms, họ đang giao dịch trên dữ liệu sai.
- Ở quy mô lớn (hàng chục nghìn người cùng xem giá), cách lấy dữ liệu quyết định chi phí hạ tầng. Phần dưới đây sẽ thấy polling lãng phí nhiều thế nào.
- Mất kết nối là chuyện **bình thường** (wifi chập chờn, laptop sleep, deploy server). UI phải luôn cho người dùng biết dữ liệu còn "sống" hay không. Vì vậy ngay lesson đầu đã hiển thị trạng thái kết nối và close code.

## Core concept

### Polling tốn ở đâu?

Polling nghĩa là client hỏi server theo chu kỳ, ví dụ cứ 1 giây gọi `GET /price` một lần, dù giá có đổi hay không.

**1. Trễ (latency).** Giá đổi ngay sau một lần poll thì phải chờ tới lần poll sau client mới biết.

- Độ trễ trung bình ≈ **interval / 2 + RTT**, xấu nhất ≈ **interval + RTT**.
- Poll mỗi 1 s thì dữ liệu cũ trung bình khoảng 500 ms. Trong trading, giá có thể đổi hàng chục lần trong khoảng đó.
- WebSocket: server đẩy ngay khi có thay đổi, độ trễ ≈ ½ RTT.

**2. Tốn băng thông.** Mỗi lần poll là một request HTTP đầy đủ: request line + header (Cookie, Authorization, User-Agent, Accept…), rồi response có status + header + body.

- Header thường chiếm **0.5–2 KB** cho mỗi lượt đi và về, trong khi phần dữ liệu thật (một con số giá) chỉ vài chục byte.
- Một frame WebSocket chỉ có header **2–14 byte**.
- Ví dụ: 10.000 người dùng × 1 poll/s × ~1.5 KB ≈ **15 MB/s**, khoảng **1.3 TB/ngày**, chủ yếu là header lặp đi lặp lại.

**3. Tốn CPU/DB phía server cho các request "không có gì mới".**

- Mỗi request phải đi hết pipeline: routing → middleware → auth → đọc cache/DB → serialize → log.
- Nếu giá không đổi, phần lớn công đó vô ích: server nhận **10.000 req/s chỉ để trả lời "chưa có gì mới"**.
- WebSocket: chi phí tỉ lệ với **số thay đổi thực sự**, không tỉ lệ với số lần hỏi.

**4. Tốn chi phí kết nối.**

- Không có keep-alive thì mỗi lần poll phải bắt tay TCP (1 RTT) và TLS (1–2 RTT) lại từ đầu.
- Có keep-alive vẫn còn chi phí theo từng request, và load balancer/proxy phải xử lý từng request một.

**5. Không thắng được cả hai phía.**

- Poll dày hơn thì dữ liệu mới hơn nhưng tốn hơn. Poll thưa hơn thì rẻ hơn nhưng dữ liệu cũ hơn.
- Polling luôn buộc phải đánh đổi giữa **độ tươi** và **chi phí**.

**6. Pin/radio trên mobile.** Request đều đặn làm sóng radio di động không được nghỉ, nên hao pin.

|                               | Polling 1 s                | WebSocket                        |
| ----------------------------- | -------------------------- | -------------------------------- |
| Độ trễ trung bình             | ~500 ms + RTT              | ~½ RTT                           |
| Overhead mỗi lần cập nhật     | ~0.5–2 KB header HTTP      | 2–14 byte frame header           |
| Request khi không có thay đổi | vẫn 1 req/s cho mỗi client | 0                                |
| Server biết client còn sống?  | không (stateless)          | có (kết nối mở, ping/pong)       |
| Độ phức tạp                   | thấp                       | cao hơn: reconnect, state, scale |

**Khi nào polling vẫn ổn?** Khi dữ liệu ít thay đổi (sao kê, báo cáo ngày), khi không cần real-time, hoặc khi hạ tầng không hỗ trợ kết nối lâu. Ngoài ra có hai lựa chọn trung gian:

- **Long polling**: server giữ request lại cho tới khi có dữ liệu mới.
- **SSE (Server-Sent Events)**: server đẩy một chiều qua HTTP.

### Handshake

```http
GET /ws HTTP/1.1
Host: localhost:5173
Connection: Upgrade
Upgrade: websocket
Sec-WebSocket-Version: 13
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==

HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
```

Sau `101`, hai bên không gửi HTTP nữa mà trao đổi **frame**. Các loại frame:

- text, binary: dữ liệu
- ping, pong: kiểm tra kết nối còn sống
- close: đóng kết nối

### readyState và close code

| readyState     | Ý nghĩa       |
| -------------- | ------------- |
| 0 `CONNECTING` | đang bắt tay  |
| 1 `OPEN`       | gửi/nhận được |
| 2 `CLOSING`    | đang đóng     |
| 3 `CLOSED`     | đã đóng       |

| Close code | Ý nghĩa                                                      | Thấy ở đâu trong app |
| ---------- | ------------------------------------------------------------ | -------------------- |
| 1000       | đóng bình thường                                             | bấm **Disconnect**   |
| 1001       | going away (tab đóng, server shutdown có báo trước)          |                      |
| 1006       | **bất thường**: không có close frame (server chết, mất mạng) | tắt api khi đang mở  |

1006 là code do browser tự đặt. Không bên nào gửi được code này qua mạng.

## Architecture

```text
Browser :5173                                     Nest api :4000
┌───────────────────────────┐                     ┌────────────────────────────┐
│ ConnectionPanel (React)   │                     │ RealtimeGateway  path /ws  │
│   ↑ status/messages       │                     │  handleConnection → welcome│
│ useConnection (hook)      │                     │  @SubscribeMessage('echo') │
│   ↑ onStatus / onMessage  │                     │  setInterval 1s → broadcast│
│ WsClient (TS thuần)       │  ws://.../ws        │     server-time            │
│   native WebSocket        │ ── Vite proxy ────► │  handleDisconnect          │
└───────────────────────────┘   (ws: true)        └────────────────────────────┘
```

Tách thành 3 tầng:

- **`WsClient`**: chỉ lo transport (socket, trạng thái, parse JSON). Không biết gì về React.
- **`useConnection`**: cầu nối giữa `WsClient` và React.
- **`ConnectionPanel`**: chỉ hiển thị.

Nhờ vậy, Lesson 04 thêm reconnect chỉ cần sửa `WsClient`, và Lesson 07 thay `useState` bằng store chỉ cần sửa `useConnection`.

Message tạm thời có dạng `{ event, data }`. Đây là quy ước của `WsAdapter` trong Nest: nó đọc field `event` để gọi đúng handler `@SubscribeMessage`. Lesson 02 sẽ thay bằng protocol riêng của mình.

## Implementation

| File                                                   | Vai trò                                                                                      |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `apps/api/src/main.ts`                                 | `app.useWebSocketAdapter(new WsAdapter(app))`: dùng thư viện `ws` (native) thay vì Socket.IO |
| `apps/api/src/realtime/realtime.gateway.ts`            | gateway: welcome, echo, server-time push, log connect/disconnect, cleanup interval           |
| `apps/api/src/realtime/realtime.gateway.spec.ts`       | test tích hợp: Nest app thật trên port 0 + Node built-in `WebSocket`                         |
| `apps/web/vite.config.ts`                              | proxy `/ws` với `ws: true`                                                                   |
| `apps/web/src/realtime/ws-client.ts`                   | `WsClient`                                                                                   |
| `apps/web/src/realtime/ws-client.test.ts`              | unit test với `FakeWebSocket`                                                                |
| `apps/web/src/realtime/ws-url.ts`                      | tạo URL `ws:`/`wss:` từ `window.location`                                                    |
| `apps/web/src/realtime/useConnection.ts`               | hook nối `WsClient` với React                                                                |
| `apps/web/src/features/connection/ConnectionPanel.tsx` | UI                                                                                           |

Gateway chạy **chung port 4000** với HTTP: `WsAdapter` gắn vào HTTP server có sẵn và xử lý request upgrade trên path `/ws`. Global prefix `api` không áp dụng cho WebSocket.

## Important code

**Server push**: không ai hỏi mà server vẫn gửi (`realtime.gateway.ts`):

```ts
afterInit(): void {
  this.serverTimeTimer = setInterval(() => this.broadcastServerTime(), SERVER_TIME_INTERVAL_MS);
}

private broadcastServerTime(): void {
  if (this.server.clients.size === 0) return;
  const message = JSON.stringify({ event: 'server-time', data: new Date().toISOString() });
  for (const client of this.server.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(message);
  }
}
```

- Chuỗi JSON được tạo **một lần**, rồi gửi cho mọi client.
- Chỉ gửi khi socket đang `OPEN`.
- Interval được dọn trong `onModuleDestroy`.

**Request/response qua socket**: giá trị return được gửi lại cho đúng client đã hỏi:

```ts
@SubscribeMessage('echo')
handleEcho(@ConnectedSocket() client: WebSocket, @MessageBody() data: unknown): WsResponse<unknown> {
  return { event: 'echo', data };
}
```

**Client: một socket duy nhất, gỡ handler khi đóng** (`ws-client.ts`):

```ts
connect(): void {
  if (this.socket) return;                 // không mở socket thứ 2
  const socket = new this.WebSocketImpl(this.url);
  ...
  socket.onclose = (ev) => {
    this.detach(socket);                   // gỡ onopen/onmessage/onclose
    this.lastClose = { code: ev.code, reason: ev.reason, wasClean: ev.wasClean };
    this.setStatus('closed');
  };
}
```

**Gửi khi chưa OPEN thì báo lỗi**, không im lặng bỏ qua:

```ts
if (!this.socket || this.socket.readyState !== READY_STATE_OPEN) {
  throw new Error(`Cannot send "${event}": socket is ${this.status}`);
}
```

**Cleanup trong React** (`useConnection.ts`):

```ts
useEffect(() => {
  const client = new WsClient(wsUrl());
  const offStatus = client.onStatus(...);
  const offMessage = client.onMessage(...);
  client.connect();
  return () => { offStatus(); offMessage(); client.close(1000, 'component unmounted'); };
}, [append]);
```

Ở dev, StrictMode cố ý mount → unmount → mount lại component. Nếu thiếu cleanup, mỗi lần mount sẽ để lại một socket mồ côi.

## Common mistakes

1. **Không đóng socket khi unmount.** Socket và listener bị rò rỉ, và mỗi frame được xử lý 2–3 lần. StrictMode làm lỗi này lộ ra ngay ở dev.
2. **Gửi khi chưa `OPEN`.** Browser ném `InvalidStateError`. Phải chờ `onopen` hoặc kiểm tra `readyState`.
3. **Nghĩ `onerror` cho biết lý do lỗi.** Vì lý do bảo mật, browser không bao giờ đưa chi tiết lỗi. Lý do thật nằm ở `onclose` (code + reason).
4. **Gọi `connect()` hai lần** sinh ra 2 socket và nhận dữ liệu trùng. `WsClient` chặn việc này.
5. **`setState` cho từng message tần suất cao.** Ở lesson này ~1 msg/s nên chấp nhận được. Ở 1000 msg/s thì React sẽ phải render 1000 lần/s. Lesson 07 và 09 xử lý chuyện này.
6. **Quên cờ `ws: true` trong proxy.** Handshake upgrade không được chuyển tiếp nên kết nối thất bại ngay.
7. **Hard-code `ws://localhost:4000`.** Lên https sẽ hỏng, vì browser chặn `ws:` (không mã hoá) trên trang https. Dùng `wss:` lấy theo `location`.

## Performance considerations

- Broadcast: tạo chuỗi JSON **một lần** rồi gửi cho N client. Không `JSON.stringify` lại cho từng client.
- Khi không có client nào, interval thoát sớm và không làm gì.
- `server-time` **không** được ghi vào log UI (chỉ cập nhật một field riêng), để không thêm một dòng log mỗi giây.
- Log được giới hạn 20 dòng, để danh sách và bộ nhớ không phình mãi.
- `useState` cho từng message là nợ kỹ thuật **có chủ ý**, sẽ trả ở Lesson 07.

## Interview questions

1. WebSocket handshake diễn ra thế nào? Vì sao bắt đầu bằng HTTP?
2. So sánh polling, long polling, SSE và WebSocket. Khi nào chọn cái nào?
3. Polling tốn chi phí ở những đâu? Hãy ước lượng băng thông cho 10k client poll mỗi giây.
4. Close code 1000, 1001, 1006 khác nhau thế nào? Vì sao không bên nào gửi được 1006?
5. Vì sao `onerror` của browser không cho biết chi tiết lỗi?
6. Làm sao tránh rò rỉ WebSocket trong React (StrictMode, unmount)?
7. WebSocket gắn chung port với HTTP server bằng cách nào?
8. Vì sao nên tách transport (`WsClient`) khỏi UI state?

## Things I should remember

- `101 Switching Protocols` → cùng một kết nối TCP, full-duplex, server push.
- Polling: trễ trung bình ≈ interval/2, và tốn header, CPU và kết nối **kể cả khi không có gì mới**.
- Lý do đóng nằm ở **`onclose`**, không phải `onerror`. 1006 = chết bất thường.
- Một socket thì một cleanup. Mọi listener đều phải trả về hàm unsubscribe.
- Chưa `OPEN` thì không `send`.

## Exercises

1. Mở DevTools → Network → lọc **WS** → click vào `/ws` → tab **Messages**. Quan sát frame `welcome`, `echo` và `server-time`. Xem tab **Headers** để thấy `101` và `Sec-WebSocket-Accept`.
2. Bấm **Disconnect** → close code `1000 (clean)`. Bấm **Connect** lại → `clientId` mới.
3. Đang mở mà tắt api (Ctrl+C) → close code `1006 (abnormal)`. UI **không** tự kết nối lại; đó là việc của Lesson 04.
4. Bỏ `return () => {...}` trong `useConnection`, reload trang, rồi xem log api: số `open:` tăng lên 2 vì StrictMode. Nhớ hoàn tác sau khi thử.
5. Tự viết một endpoint REST `GET /api/time` rồi poll nó mỗi 200 ms. Trong tab Network, so sánh số request và tổng byte với WebSocket trong 10 giây.
6. Thử gửi chuỗi không phải JSON từ console: `new WebSocket('ws://localhost:5173/ws').onopen = function () { this.send('hello') }`. Server phản ứng thế nào? (Gợi ý cho Lesson 02: cần protocol và validate dữ liệu ở biên.)
