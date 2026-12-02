# Production considerations (Socket.IO so với WebSocket thuần, và vận hành)

> **Lesson 13**: so sánh Socket.IO bằng một demo tách riêng (`apps/socketio-demo/`). Mọi phần dưới đây là của Lesson 13.
> **Lesson 14** sẽ viết tiếp file này: observability, security, scaling, final review.
>
> Code Lesson 13: `apps/socketio-demo/src/` (`server.ts`, `client.ts`, `raw-frames.ts`, `protocol.ts`, `price-feed.ts`, `demo.test.ts`).
>
> Bản tóm tắt theo lesson: [lesson-13-socketio-comparison](../lessons/lesson-13-socketio-comparison.md).

## Thuật ngữ (đọc trước)

WebSocket, frame, handshake: xem [01-websocket-basics](01-websocket-basics.md). Envelope, discriminated union, `requestId`: xem [02-message-protocol](02-message-protocol.md). Backoff, jitter, heartbeat, half-open: xem [03-reconnection](03-reconnection.md). seq, gap, replay, ring buffer: xem [04-sequence-and-replay](04-sequence-and-replay.md).

### Socket.IO (Lesson 13)

- **Socket.IO**: thư viện realtime gồm server (`socket.io`) và client (`socket.io-client`). Nó **không phải** WebSocket: nó là một protocol riêng chạy **trên** WebSocket hoặc trên HTTP. Client `new WebSocket(url)` thường không nói chuyện được với server Socket.IO, và ngược lại. Giống hai người cùng dùng điện thoại nhưng nói hai thứ tiếng.
- **Engine.IO**: tầng dưới của Socket.IO. Nó lo transport (WebSocket hoặc polling), handshake, ping/pong. Ký tự đầu của mỗi frame là loại gói: `0` open, `1` close, `2` ping, `3` pong, `4` message.
- **Socket.IO packet**: nằm trong một Engine.IO message (`4…`). Ký tự thứ hai là loại: `0` CONNECT, `1` DISCONNECT, `2` EVENT, `3` ACK, `4` CONNECT_ERROR. Ví dụ `42["price",{…}]` = message + EVENT tên `price`.
- **Transport**: đường chở dữ liệu. Socket.IO có hai loại: `websocket` và `polling`.
- **HTTP long-polling**: client gửi GET, server giữ request đến khi có dữ liệu mới trả về, client lại gửi GET mới. Dùng khi proxy hay firewall công ty chặn WebSocket. Đắt hơn: mỗi lượt là một HTTP request có header.
- **Fallback / upgrade**: mặc định Socket.IO mở bằng polling (chắc chắn qua được) rồi **nâng** lên WebSocket nếu được. `transports: ['websocket']` bỏ bước polling.
- **sid**: id phiên Engine.IO, nằm trong handshake. **pid** (private id): id phiên Socket.IO, dùng để khôi phục phiên.
- **Namespace**: kênh logic trên cùng một kết nối (`/`, `/admin`). Demo chỉ dùng `/`.
- **Room**: một Set socket phía server. `socket.join('BTCUSDT')`, `io.to('BTCUSDT').emit(...)`. Client **không** thấy room, room chỉ tồn tại ở server và mất khi phiên mất.
- **Ack (acknowledgement)**: `emit('x', data, callback)`. Server gọi callback, client nhận trả lời. Giống request/response trên socket, tương đương `requestId` tự viết ở Lesson 02.
- **`emitWithAck` / `timeout(ms)`**: bản Promise của ack. Không có trả lời trong `ms` thì reject. Mặc định **không có** timeout: callback có thể chờ mãi.
- **Send buffer**: client mất kết nối mà vẫn gọi `emit` thì **không báo lỗi**. Message vào hàng đợi và được gửi khi nối lại. **`volatile.emit`**: bản không buffer, offline thì bỏ.
- **Connection state recovery**: tính năng của Socket.IO ≥ 4.6. Rớt mạng **ngắn** (≤ `maxDisconnectionDuration`) thì server phát lại event bị lỡ và khôi phục room. Client biết qua `socket.recovered`.
- **Offset (recovery)**: khi bật recovery, mỗi EVENT có thêm một chuỗi ở cuối (ví dụ `"Q8rICZT"`). Đây là "seq ẩn" mà server dùng để biết client đã nhận tới đâu. App không đọc được nó.
- **Delivery guarantee (mức đảm bảo giao)**: **at-most-once** = tối đa một lần, có thể mất. **at-least-once** = ít nhất một lần, có thể trùng. **exactly-once** = đúng một lần, rất khó. Socket.IO mặc định là at-most-once.
- **Sticky session**: khi có nhiều server, mọi request của một client phải đến **cùng** một server. Polling của Socket.IO bắt buộc phải có (Lesson 14 nói kỹ).
- **Adapter (Socket.IO)**: lớp để `io.to(room).emit` chạy qua nhiều server (Redis, Postgres...). Khác với `WsAdapter` của Nest ở Lesson 01.
- **Type stripping**: Node 24 chạy thẳng file `.ts` bằng cách xoá phần type, không biên dịch. Demo dùng nó nên không cần bước build.

## What I learned

- Socket.IO là **protocol + thư viện**, không phải "WebSocket xịn hơn". Đổi sang nó là đổi protocol ở cả hai đầu.
- Phần nó cho sẵn trùng với Lesson 01–04: reconnect có backoff + jitter, heartbeat, room, ack, fallback polling.
- Phần nó **không** cho chính là phần Lesson 02, 05, 06 tốn công: validate input, seq cho app nhìn thấy, phát hiện gap, khôi phục sau khi rớt lâu (REST snapshot), chặn lệnh gửi muộn.
- Mặc định của nó đúng cho chat, nhưng có bẫy với trading: lệnh đặt lúc offline được gửi muộn 7 giây mà không báo lỗi gì.

## Why this matters in Fintech

- **Lệnh gửi muộn là lệnh sai.** Demo đo được `placed while OFFLINE: ack, late by 6998 ms`. Bảy giây sau giá đã khác. App trading phải từ chối, hoặc hỏi lại người dùng, chứ không âm thầm gửi. Socket.IO làm ngược lại theo mặc định.
- **Mất dữ liệu mà không biết là tệ nhất.** Rớt lâu hơn cửa sổ recovery thì event mất, và Socket.IO không báo. Chỉ có counter `n` mà demo tự thêm mới cho thấy lỗ. App tài chính cần seq của chính nó (Lesson 05).
- **Client không chỉ là web.** App mobile, bot của khách, đối tác: với WebSocket + JSON, ai cũng nối được bằng thư viện chuẩn. Với Socket.IO, ai cũng phải dùng SDK Socket.IO. Vì vậy Binance, Coinbase, Kraken đều công bố API bằng WebSocket thuần + JSON.
- **Không validate.** Interface TypeScript của Socket.IO chỉ tồn tại lúc compile. `emit('placeOrder', "lol")` vẫn đến được handler.

## Core concept

### Bảng so sánh (đối chiếu từng lesson)

| Việc          | App chính (ws + protocol tự viết)                             | Socket.IO                                 | Ghi chú                                               |
| ------------- | ------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------- |
| Framing       | JSON envelope `{type, stream, seq, timestamp, payload}` (L02) | `42["event", …args]`                      | Socket.IO gọn hơn, nhưng không có seq/timestamp       |
| Validate      | zod ở boundary, sai thì trả `ERROR` (L02)                     | không có, tự kiểm tra trong handler       | test "types do not validate"                          |
| Subscribe     | `SUBSCRIBE` + `requestId` → `SUBSCRIBED` (L02)                | `socket.join(room)` + ack                 | ack tiện hơn `requestId`                              |
| Fan-out       | `subscribersOf(symbol)` (L03)                                 | `io.to(room).emit`                        | tương đương                                           |
| Heartbeat     | PING/PONG tầng app + ws ping (L04)                            | có sẵn (Engine.IO `2`/`3`)                | Socket.IO thắng                                       |
| Reconnect     | `ConnectionManager`, full jitter (L04)                        | có sẵn, backoff ×2, jitter 0.5            | Socket.IO thắng                                       |
| Sau reconnect | RESYNCING gửi lại SUBSCRIBE (L04)                             | room **mất**, tự join lại trong `connect` | như nhau, đều phải tự làm                             |
| Seq + gap     | `SequenceTracker` theo stream (L05)                           | không có                                  | offset recovery bị ẩn                                 |
| Replay ngắn   | RESYNC từ ring buffer 2000 frame (L05)                        | `connectionStateRecovery`                 | Socket.IO: không có seq, không chọn được điểm bắt đầu |
| Rớt lâu       | REST snapshot + seq (L06)                                     | không có gì: mất và không báo             | điểm quyết định cho fintech                           |
| Offline emit  | `send` throw khi socket đóng                                  | **buffer, gửi muộn**                      | bẫy, phải tự chặn                                     |
| Fallback      | không có (WebSocket hoặc không gì)                            | long-polling                              | Socket.IO thắng ở mạng bị chặn                        |
| Client khác   | thư viện WebSocket nào cũng được                              | phải dùng SDK Socket.IO                   | lock-in                                               |

### Hai kiểu "disconnect"

```text
mạng rớt / server sập / transport đóng  → reason "transport close" → client TỰ reconnect
server gọi socket.disconnect(true)      → reason "io server disconnect" → client KHÔNG reconnect
client gọi socket.disconnect()          → reason "io client disconnect" → KHÔNG reconnect
```

`socket.active` cho biết client còn định reconnect hay không. Server dùng `disconnect()` để đuổi client (ví dụ token hết hạn) mà không bị nối lại ngay.

### Recovery khác seq + replay ở đâu

```text
Lesson 05 (của ta):  client biết lastSeq=1023 → RESYNC {fromSeq:1024}
                     server còn 1024.. trong buffer → replay; hết → REPLAY_UNAVAILABLE → REST snapshot
                     client LUÔN biết mình đúng hay thiếu.

Socket.IO recovery:  client gửi lại pid + offset cuối (ẩn) khi reconnect
                     trong cửa sổ → recovered=true, event lỡ được phát lại, room còn
                     quá cửa sổ / server restart → recovered=false, phiên MỚI, event lỡ MẤT, không báo gì
```

Recovery là tối ưu cho rớt ngắn, không phải cơ chế đúng đắn. Với dữ liệu tiền vẫn cần seq + snapshot.

## Architecture

```text
apps/socketio-demo/  (package riêng, cổng 3001, không đụng app chính)

  server.ts  createDemoServer({port, ticksPerSecond, recoveryMs})
    http.Server + new Server(http, { pingInterval 5s, pingTimeout 3s, maxHttpBufferSize 64KB,
                                     connectionStateRecovery? })
    on 'subscribe'  → validate → socket.join(symbol) → ack({ok, rooms})
    on 'placeOrder' → validate → orders.push → ack({ok, receivedAt})
    on 'slow'       → không bao giờ ack
    price-feed.ts   → io.to(symbol).emit('price', {symbol, price, n})

  client.ts     socket.io-client CLI: join lại khi phiên mới, đếm lỗ theo n, đặt lệnh mỗi 5 s
                và một lệnh "placed while OFFLINE" mỗi lần mất kết nối
  raw-frames.ts WebSocket thuần của Node: tự handshake (40, 420[...]) và in từng frame,
                cộng một GET polling để thấy transport fallback
  demo.test.ts  10 test trên server thật, cổng ngẫu nhiên
```

## Implementation

| File                                    | Nội dung                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `apps/socketio-demo/package.json`       | `socket.io` + `socket.io-client` 4.8.4. Script `server` / `client` / `frames` chạy `node src/*.ts` (type stripping) |
| `apps/socketio-demo/tsconfig.json`      | `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`: chỉ cú pháp Node xoá type được                        |
| `src/protocol.ts`                       | `ServerToClientEvents` / `ClientToServerEvents` (chỉ có lúc compile), `isDemoSymbol`                                |
| `src/server.ts`                         | factory dùng cho cả test và `pnpm demo:socketio`                                                                    |
| `src/raw-frames.ts`                     | `captureFrames`, `pollingHandshake`, `describeFrame`                                                                |
| `src/client.ts`                         | CLI quan sát reconnect, room, send buffer                                                                           |
| `src/demo.test.ts`                      | framing, polling, room, validate, ack timeout, reconnect, server disconnect, send buffer, recovery ngắn/dài         |
| root `package.json`, `eslint.config.js` | script `demo:socketio`, globals Node cho package mới                                                                |

## Important code

### Framing nhìn bằng WebSocket thuần (output thật của `pnpm --filter @fintech/socketio-demo frames`)

```text
--- HTTP long-polling handshake (the fallback transport) ---
0{"sid":"R3SELzHlcPfXSfFBAAAA","upgrades":["websocket"],"pingInterval":5000,"pingTimeout":3000,"maxPayload":65536}

--- WebSocket transport, frame by frame ---
 103 B  0{"sid":"E4FNgXLkEdYn7GHxAAAB","upgrades":[],"pingInterval":5000,"ping…  Engine.IO OPEN
  61 B  40{"sid":"gUUdn77ORF1EU06pAAAA","pid":"7o-N1BXTD9mCCiQjAAAB"}             Socket.IO CONNECT
  36 B  430[{"ok":true,"rooms":["BTCUSDT"]}]                                      Socket.IO ACK
  68 B  42["price",{"symbol":"BTCUSDT","price":"90000.10","n":10},"Q8rICZT"]      Socket.IO EVENT
```

`"Q8rICZT"` ở cuối EVENT là offset của connection state recovery. Tắt recovery thì không có nó.

### Validate bằng tay (`apps/socketio-demo/src/server.ts`)

```ts
socket.on('subscribe', (symbol, ack) => {
  // Types say DemoSymbol, the wire says "anything". Validate.
  if (typeof ack !== 'function') return;
  if (!isDemoSymbol(symbol)) {
    ack({ ok: false, error: `unknown symbol ${String(symbol)}` });
    return;
  }
  void socket.join(symbol);
  ack({ ok: true, rooms: [...socket.rooms].filter((room) => room !== socket.id) });
});
```

### Join lại khi phiên mới (`apps/socketio-demo/src/client.ts`)

```ts
socket.on('connect', () => {
  if (socket.recovered) return; // rooms and missed events were restored by the server
  // A fresh session: server-side rooms died with the old one. Subscribe again.
  socket.emit('subscribe', symbol, (reply) => console.log('subscribe ack', reply));
});
```

Cùng ý với RESYNCING của Lesson 04: subscription là state phía server, chết theo phiên.

### Cái bẫy, có test (`apps/socketio-demo/src/demo.test.ts`)

```ts
c.once('disconnect', () => {
  c.emit('placeOrder', placed, () => undefined); // no error: it goes to the send buffer
});
dropTransport(c);
await nextConnect(c);
// ...
expect(received!.receivedAt - placed.createdAt).toBeGreaterThanOrEqual(250);
```

Cách chặn: kiểm `socket.connected` trước khi đặt lệnh, dùng `volatile.emit`, hoặc để server từ chối lệnh có `createdAt` quá cũ. Cách cuối là cách đúng, vì server là nơi duy nhất biết chắc thời điểm.

## Common mistakes

- Nghĩ Socket.IO "là WebSocket" rồi nối `new WebSocket('ws://…/socket.io')` và thấy toàn frame `0{…}`, `2` lạ.
- Tin `ClientToServerEvents` là validate. Nó chỉ là type, payload từ client vẫn là bất cứ thứ gì.
- Quên join lại room sau phiên mới, nên reconnect "thành công" mà không còn dữ liệu chảy về (test "rooms are gone").
- Dùng `emit` cho lệnh tiền mà không biết về send buffer: lệnh tới muộn.
- `emit` có callback mà không `timeout()`: callback chờ mãi, UI kẹt ở "đang gửi…".
- Coi `connectionStateRecovery` là đảm bảo giao: rớt lâu hơn cửa sổ hoặc server restart là mất, mà không có báo.
- Chạy nhiều server Socket.IO sau load balancer không có sticky session: polling gửi request vào server không biết `sid`, báo lỗi "Session ID unknown" (Lesson 14).
- Để mặc định `transports: ['polling', 'websocket']` dù không cần: mỗi kết nối tốn thêm vài HTTP request trước khi upgrade.

## Performance considerations

Đo trong Lesson 13 (cùng một giá BTC, máy dev):

|                                                                         | byte/frame  | ghi chú                                         |
| ----------------------------------------------------------------------- | ----------- | ----------------------------------------------- |
| Envelope của app chính (`PRICE_UPDATE` có `stream`, `seq`, `timestamp`) | 183 B       | metadata là thứ làm được gap detection + replay |
| Socket.IO `42["price",{…}]` cùng payload                                | 85 B        | không seq, không timestamp                      |
| Socket.IO + offset recovery                                             | khoảng 95 B |                                                 |

- Vì vậy frame lớn hơn **không phải** do WebSocket kém hiệu quả, mà do ta chọn mang `seq`/`timestamp`. Có thể rút gọn tên khoá (`t`, `s`, `q`) hoặc dùng binary như MessagePack (Socket.IO có `socket.io.msgpack.min.js`).
- Bundle client: `socket.io.esm.min.js` 40.8 KB, gzip **13.0 KB**. WebSocket của trình duyệt: 0 KB. Code transport + policy tự viết (`ws-client`, `connection-manager`, `backoff`, `sequence-tracker`, `stream-sync`) là 37 KB **source có comment**, gzip 10.4 KB. Sau khi minify sẽ nhỏ hơn nhiều, và trong đó đã có seq/replay mà Socket.IO không có.
- Polling: mỗi lượt là một HTTP request đầy đủ header. Ở 1000 msg/s, Socket.IO gộp nhiều packet vào một response nên không phải 1000 request, nhưng độ trễ và CPU vẫn cao hơn WebSocket.
- Recovery giữ event lỡ trong bộ nhớ server cho từng phiên đang rớt. Nhiều client rớt cùng lúc (deploy, sự cố mạng) thì bộ nhớ tăng vọt.

## Interview questions

1. Socket.IO có phải WebSocket không? Client WebSocket thuần nối vào server Socket.IO được không?
2. Giải thích frame `42["price",{…}]` và `430[{…}]`.
3. Khi nào cần fallback long-polling? Nó tốn gì?
4. Socket.IO cho sẵn những gì mà ta phải tự viết ở app chính?
5. Vì sao Socket.IO mặc định là at-most-once? `connectionStateRecovery` thay đổi điều đó đến đâu?
6. Send buffer là gì, và vì sao nó nguy hiểm cho việc đặt lệnh? Chặn bằng cách nào?
7. "transport close" khác "io server disconnect" thế nào?
8. Sau khi reconnect, room còn không? Khi nào còn?
9. Vì sao các sàn lớn công bố API bằng WebSocket thuần chứ không bằng Socket.IO?
10. Scale Socket.IO lên nhiều server cần gì (sticky session, adapter)?

## Things I should remember

- Socket.IO = protocol riêng (Engine.IO + Socket.IO) trên WebSocket hoặc polling. Không tương thích với WebSocket thuần.
- Nó tiết kiệm Lesson 01–04 (reconnect, heartbeat, room, ack), không tiết kiệm Lesson 05–06 (seq, gap, snapshot).
- Mặc định at-most-once. Recovery chỉ cho rớt ngắn, và không báo khi thất bại.
- Offline `emit` bị buffer: lệnh tiền phải kiểm `connected`, hoặc server từ chối lệnh cũ.
- Types không phải validation.
- Chọn Socket.IO khi cần nhanh, client chỉ là web, mạng có thể chặn WebSocket, dữ liệu không phải tiền (chat, thông báo, presence).

## Exercises

1. Chạy `pnpm demo:socketio`, mở thêm terminal chạy `pnpm --filter @fintech/socketio-demo frames`. Chỉ vào từng frame và nói tên của nó.
2. Trong `client.ts`, bật `transports: ['polling']`. Chạy client, xem server log, và đếm request trong một giây (gợi ý: thêm log vào `io.engine.on('connection')` hoặc dùng proxy).
3. Sửa `client.ts` để **không** gửi lệnh khi `!socket.connected` (báo lỗi cho người dùng). Rồi làm cách thứ hai: server từ chối lệnh có `Date.now() - createdAt > 1000`. So sánh hai cách.
4. Thêm `seq` vào `PriceTick` ở server (một counter cho mỗi room) và một `resync` có ack trả về tick từ một ring buffer. Bạn vừa viết lại Lesson 05 trên Socket.IO: phần nào Socket.IO giúp, phần nào không?
5. Đặt `recoveryMs: 2000`, chạy client, tắt server rồi bật lại trong 1 s. `recovered` là gì? Vì sao? (Gợi ý: phiên nằm trong bộ nhớ process.)
6. Chạy hai server demo ở cổng 3001 và 3002 sau một proxy round-robin không có sticky session, với transport polling. Ghi lại lỗi thấy được.
