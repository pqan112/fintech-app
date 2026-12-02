# Production considerations (Socket.IO so với WebSocket thuần, và vận hành)

> **Lesson 13**: so sánh Socket.IO bằng một demo tách riêng (`apps/socketio-demo/`). Các phần có nhãn "(Lesson 13)".
> **Lesson 14**: observability, bảo vệ ở biên (Origin, rate limit, kích thước frame, slow consumer), health/readiness, thiết kế auth, scaling, review kiến trúc cuối. Các phần có nhãn "(Lesson 14)".
>
> Code Lesson 13: `apps/socketio-demo/src/` (`server.ts`, `client.ts`, `raw-frames.ts`, `protocol.ts`, `price-feed.ts`, `demo.test.ts`).
> Code Lesson 14: `apps/api/src/realtime/` (`token-bucket.ts`, `origin.ts`, `ws-adapter.ts`, `client-connection.ts`, `realtime.gateway.ts`), `apps/api/src/observability/`, `apps/api/src/health/readiness.controller.ts`, `apps/web/src/features/connection/ServerMetricsPanel.tsx`.
>
> Bản tóm tắt theo lesson: [lesson-13-socketio-comparison](../lessons/lesson-13-socketio-comparison.md), [lesson-14-production](../lessons/lesson-14-production.md).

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

### Vận hành và bảo mật (Lesson 14)

- **Observability (khả năng quan sát)**: nhìn từ bên ngoài mà biết bên trong server đang làm gì. Gồm ba thứ: **metrics** (con số theo thời gian: 1050 frame/s), **logs** (dòng chữ cho từng sự kiện: "closing c1"), **traces** (đường đi của một request qua nhiều service). Giống bảng đồng hồ trên xe: không mở nắp capo vẫn biết tốc độ, nhiệt độ.
- **Counter / gauge / histogram**: ba kiểu metric. Counter chỉ tăng (tổng frame đã gửi). Gauge lên xuống (số kết nối đang mở). Histogram ghi phân bố (bao nhiêu lần trễ 1 ms, bao nhiêu lần 50 ms) để tính percentile.
- **Percentile (p50, p99)**: sắp xếp mọi lần đo, p99 là giá trị mà 99% lần đo nhỏ hơn. p50 = "bình thường", p99 = "lúc tệ". Trung bình che mất lúc tệ: 99 lần 1 ms + 1 lần 500 ms có trung bình 6 ms, nhưng người dùng nhớ lần 500 ms.
- **Event loop lag (độ trễ vòng lặp sự kiện)**: Node chạy toàn bộ JS trên một luồng. Một callback chạy 200 ms thì mọi timer, frame, request khác phải xếp hàng 200 ms. Lag là khoảng chờ đó. Giống một quầy thu ngân duy nhất: một khách trả bằng xu là cả hàng đứng.
- **RSS / heap**: RSS = tổng RAM process đang giữ. Heap = phần RAM cho object JS. RSS tăng mãi = rò bộ nhớ hoặc buffer phình (slow consumer).
- **Prometheus / Grafana / OpenTelemetry**: bộ công cụ chuẩn. Prometheus đi "cào" (scrape) `/metrics` mỗi 15 s và lưu lại. Grafana vẽ biểu đồ. OpenTelemetry là chuẩn chung để xuất metrics/logs/traces. Ở đây ta chỉ trả JSON, không cài công cụ nào.
- **Liveness / readiness**: liveness = "process còn sống, còn trả lời". Fail thì khởi động lại process. Readiness = "làm được việc" (DB trả lời). Fail thì ngừng gửi traffic tới nhưng **không** khởi động lại. Giống nhân viên: còn thở (liveness) khác với có máy tính để làm việc (readiness).
- **Load balancer (bộ cân bằng tải)**: đứng trước nhiều server, chia request cho chúng, và hỏi health check để biết server nào nhận được.
- **Origin header**: header trình duyệt tự gắn vào request, cho biết trang nào gửi (`http://localhost:5173`). JavaScript trên trang **không sửa được** nó.
- **CORS**: luật của trình duyệt chặn trang A đọc response từ server B. **Không áp dụng cho WebSocket.**
- **CSWSH (Cross-Site WebSocket Hijacking)**: trang lạ (evil.example) mở WebSocket tới server của ta. Trình duyệt tự gửi cookie của người dùng, nên trang lạ nói chuyện với server **dưới danh nghĩa người dùng**. Chặn bằng kiểm Origin và bằng auth không dựa vào cookie.
- **Allowlist**: danh sách được phép, mọi thứ khác bị từ chối. Ngược với blocklist (danh sách cấm), vốn luôn thiếu.
- **verifyClient**: hook của thư viện `ws`, chạy **trước** khi HTTP request được nâng thành WebSocket. Trả `false` thì client nhận HTTP 401 và không bao giờ có socket.
- **Rate limit (giới hạn tần suất)**: giới hạn số việc một client được làm trong một khoảng thời gian.
- **Token bucket (xô token)**: cách rate limit phổ biến. Xô chứa tối đa 40 token, tự đổ thêm 20 token/giây. Mỗi lệnh lấy một token. Hết token thì lệnh bị từ chối. Cho phép "một nắm" lệnh cùng lúc (burst), nhưng trung bình không vượt 20/s. Giống cuộn vé tự nhả: bốc một lúc nhiều vé được, nhưng không nhanh hơn tốc độ nhả.
- **Burst**: một loạt việc dồn vào cùng lúc (khi reconnect, app gửi SUBSCRIBE + SET_RATE + PING liền nhau).
- **Close code 1008 / 1009**: mã đóng WebSocket chuẩn. 1008 = vi phạm chính sách (ở đây: spam). 1009 = message quá lớn. Client đọc được mã này trong sự kiện `close`.
- **maxPayload**: kích thước frame lớn nhất server chấp nhận. Lớn hơn thì `ws` đóng kết nối 1009 **trước khi** đọc frame vào RAM hay `JSON.parse`.
- **DoS (Denial of Service)**: làm server không phục vụ được người khác, bằng cách bắt nó tốn CPU/RAM. Frame 100 MB, 10 000 lệnh/s là ví dụ.
- **Slow consumer (client đọc chậm)**: client không đọc kịp tốc độ server gửi (mạng 3G yếu, tab bị treo). Dữ liệu dồn trong RAM server.
- **bufferedAmount**: số byte đã `send()` nhưng chưa ra khỏi máy. Nó tăng mãi = client không đọc kịp.
- **Backpressure (áp lực ngược)**: tín hiệu "chậm lại, bên kia chưa nhận kịp". Ống nước bị tắc thì nước dồn ngược. `bufferedAmount` là tín hiệu backpressure của WebSocket.
- **Fan-out**: một event gửi tới nhiều client. 1 giá BTC × 5000 client = 5000 lần `send`.
- **Horizontal scaling (scale ngang)**: thêm nhiều server giống nhau thay vì mua một server mạnh hơn (scale dọc).
- **Pub/sub (publish/subscribe)**: một kênh trung gian. Bên phát gửi vào kênh, mọi bên đăng ký kênh đều nhận. Redis, NATS, Kafka, Postgres `LISTEN/NOTIFY` đều làm được.
- **Sharding**: chia dữ liệu hoặc client theo một khoá (symbol, userId) cho nhiều server, mỗi server giữ một phần.
- **Epoch**: số "kỷ nguyên" của một chuỗi seq. Server restart hay đổi server thì seq bắt đầu lại, epoch tăng, client biết phải lấy snapshot mới thay vì đòi replay.
- **Ticket (vé một lần)**: chuỗi ngẫu nhiên ngắn hạn (30 s, dùng một lần) mà client lấy qua REST đã đăng nhập, rồi gắn vào URL WebSocket. Thay cho việc để token dài hạn trong URL.
- **JWT**: token có chữ ký, chứa userId và hạn dùng. Server kiểm chữ ký mà không cần tra DB.

## What I learned

- Socket.IO là **protocol + thư viện**, không phải "WebSocket xịn hơn". Đổi sang nó là đổi protocol ở cả hai đầu.
- Phần nó cho sẵn trùng với Lesson 01–04: reconnect có backoff + jitter, heartbeat, room, ack, fallback polling.
- Phần nó **không** cho chính là phần Lesson 02, 05, 06 tốn công: validate input, seq cho app nhìn thấy, phát hiện gap, khôi phục sau khi rớt lâu (REST snapshot), chặn lệnh gửi muộn.
- Mặc định của nó đúng cho chat, nhưng có bẫy với trading: lệnh đặt lúc offline được gửi muộn 7 giây mà không báo lỗi gì.

- **(Lesson 14)** Server realtime chạy được trên máy dev mới là nửa đường. Nửa còn lại: biết nó đang làm gì (metrics), biết khi nào nó không làm được (readiness), và không để một client làm hỏng phần còn lại (Origin, rate limit, `maxPayload`, slow consumer).
- **(Lesson 14)** Kiểm soát ở biên phải chạy **trước** phần tốn kém. Origin trước khi có socket. `maxPayload` trước khi đọc frame. Rate limit trước khi `JSON.parse`.
- **(Lesson 14)** Bỏ frame của client chậm là **an toàn** chỉ vì ta có seq (Lesson 05): client thấy lỗ và tự khôi phục. Không có seq thì bỏ frame = sai dữ liệu không ai biết.
- **(Lesson 14)** Scale một server WebSocket khó hơn scale REST, vì mỗi kết nối là state nằm trong RAM một server cụ thể.

## Why this matters in Fintech

- **Lệnh gửi muộn là lệnh sai.** Demo đo được `placed while OFFLINE: ack, late by 6998 ms`. Bảy giây sau giá đã khác. App trading phải từ chối, hoặc hỏi lại người dùng, chứ không âm thầm gửi. Socket.IO làm ngược lại theo mặc định.
- **Mất dữ liệu mà không biết là tệ nhất.** Rớt lâu hơn cửa sổ recovery thì event mất, và Socket.IO không báo. Chỉ có counter `n` mà demo tự thêm mới cho thấy lỗ. App tài chính cần seq của chính nó (Lesson 05).
- **Client không chỉ là web.** App mobile, bot của khách, đối tác: với WebSocket + JSON, ai cũng nối được bằng thư viện chuẩn. Với Socket.IO, ai cũng phải dùng SDK Socket.IO. Vì vậy Binance, Coinbase, Kraken đều công bố API bằng WebSocket thuần + JSON.
- **Không validate.** Interface TypeScript của Socket.IO chỉ tồn tại lúc compile. `emit('placeOrder', "lol")` vẫn đến được handler.
- **(Lesson 14) "Giá bị trễ" là sự cố tiền.** Event loop lag p99 200 ms nghĩa là giá người dùng thấy cũ 200 ms và lệnh đặt trên giá đó. Đây là con số đầu tiên phải xem khi có khiếu nại.
- **(Lesson 14) CSWSH trên sàn = đặt lệnh hộ người khác.** Người dùng đang đăng nhập mở một trang lạ. Trang đó mở WebSocket tới sàn bằng cookie của họ và gửi `PLACE_ORDER`. Kiểm Origin + auth bằng ticket chặn được việc này.
- **(Lesson 14) Một client không được làm chậm mọi client.** Lúc thị trường biến động mạnh, tốc độ message tăng vọt, đúng lúc nhiều client mobile đọc không kịp. Không có giới hạn buffer thì RAM server phình và process chết **giữa lúc thị trường căng nhất**.
- **(Lesson 14) Regulator hỏi "lúc 10:03 chuyện gì xảy ra".** Metrics + log có cấu trúc là bằng chứng. Không có chúng thì không trả lời được.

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

### Bốn lớp bảo vệ ở biên, theo thứ tự rẻ → đắt (Lesson 14)

```text
HTTP upgrade ──► [1] Origin allowlist (verifyClient)   sai → HTTP 401, không có socket
                     │
frame đến ─────► [2] maxPayload 16 KB (ws)             to hơn → close 1009, chưa đọc vào RAM
                     │
                 [3] token bucket 40 burst, 20/s       hết token → bỏ lệnh, ERROR RATE_LIMITED một lần
                     │                                 100 lần liên tiếp → close 1008
                 [4] zod parseClientCommand (L02)      sai → ERROR INVALID_*
                     │
                 CommandHandler
```

Thứ tự là quan trọng: mỗi lớp chặn trước khi lớp sau tốn công. Rate limit đặt **trước** parse: kẻ spam không được tiêu CPU cho `JSON.parse`.

Vì sao chỉ gửi `ERROR RATE_LIMITED` **một lần**, rồi im lặng: trả lời từng frame spam làm traffic gấp đôi, và kẻ spam đang muốn đúng điều đó.

### Slow consumer: bỏ, rồi cắt (Lesson 14)

```text
bufferedAmount của một client
  ≤ 1 MB   gửi bình thường
  > 1 MB   BỎ frame stream (market, orders, transactions) → client thấy lỗ seq → RESYNC / snapshot
           frame control (PONG, ERROR, WELCOME) vẫn gửi
  > 8 MB   terminate → client reconnect + resync
```

Ba lựa chọn khi client đọc chậm, và vì sao chọn cái này:

| Cách                                     | Hậu quả                                                           |
| ---------------------------------------- | ----------------------------------------------------------------- |
| Buffer mãi (mặc định của `ws`)           | RAM server phình, chết cả process, mọi người mất kết nối          |
| Chặn producer (backpressure kiểu stream) | một client chậm làm **mọi** client chậm theo (fan-out)            |
| **Bỏ frame + seq cho client tự biết**    | client chậm mất vài frame và tự khôi phục; người khác không bị gì |

Coalescing phía server (chỉ giữ giá mới nhất cho client chậm) còn tốt hơn nữa, nhưng phức tạp hơn. Lesson 09 đã làm điều đó ở client.

### Liveness vs readiness (Lesson 14)

```text
GET /api/health        → 200 {status:'ok'}             process trả lời được
GET /api/health/ready  → 200 {status:'ready', checks:{database:'ok'}}
                       → 503 {status:'not_ready', checks:{database:'down'}}   (trả lời trong ≤ 1 s)
```

Nếu readiness fail mà orchestrator khởi động lại api thì DB vẫn chết, api khởi động lại mãi (restart loop). Vì vậy hai endpoint khác nhau.

### Thiết kế auth cho WebSocket (Lesson 14, chỉ thiết kế, không code)

Vấn đề: trình duyệt **không cho** gắn header `Authorization` vào `new WebSocket(url)`. Các cách:

| Cách                                | Vấn đề                                                                |
| ----------------------------------- | --------------------------------------------------------------------- |
| Cookie phiên                        | tự gửi theo → CSWSH, phải có Origin check                             |
| JWT dài hạn trong URL `?token=`     | URL nằm trong log của proxy, lịch sử trình duyệt → lộ token           |
| Token trong frame đầu tiên (`AUTH`) | được, nhưng socket chưa xác thực đã chiếm tài nguyên; phải có timeout |
| `Sec-WebSocket-Protocol` chứa token | hack, một số proxy log header này                                     |
| **Ticket một lần**                  | được chọn: ngắn hạn, dùng một lần, lộ ra cũng vô dụng                 |

```text
1. POST /api/ws-ticket   (REST, đã đăng nhập bằng cookie/JWT, có CSRF/CORS bảo vệ)
   → { ticket: "k3J9…", expiresIn: 30 }        server lưu ticket → userId, hết hạn 30 s
2. new WebSocket('wss://…/ws?ticket=k3J9…')
3. verifyClient: tra ticket, xoá ngay (một lần), hết hạn → 401
   OK → gắn userId vào ClientConnection
4. Token hết hạn khi socket còn mở: server gửi AUTH_EXPIRED rồi đóng 4001, client lấy ticket mới và nối lại
```

Sau khi có userId: `ORDER_UPDATED` và `TRANSACTION_CREATED` chỉ gửi cho đúng chủ (hiện tại gửi cho mọi connection vì app chưa có user).

### Scaling: từ 1 server lên nhiều server (Lesson 14, chỉ thiết kế)

```text
Hiện tại (1 process):
  MockMarketDataProvider ──► MarketEventPublisher ──► ring buffer ──► ConnectionRegistry ──► N client

Nhiều instance:
                         ┌──► api-1 (registry, ring buffer) ──► client A, B
  market engine ──► pub/sub (Redis / NATS) ──► api-2 (registry, ring buffer) ──► client C, D
  (một nguồn seq)        └──► api-3 ...
  orders/tx ──► Postgres (nguồn sự thật) ──► LISTEN/NOTIFY hoặc outbox ──► pub/sub
```

Những gì phải đổi:

1. **seq phải do MỘT nơi cấp** (engine hoặc DB), không phải mỗi api tự đếm. Không thì client chuyển server thấy seq nhảy lung tung.
2. **Ring buffer replay**: mỗi api giữ bản riêng (nhận cùng stream từ pub/sub), hoặc một store chung (Redis Streams). Client reconnect vào server khác vẫn RESYNC được.
3. **Epoch**: server/engine restart thì seq reset. Thêm `epoch` vào WELCOME; epoch khác thì client bỏ replay, lấy REST snapshot.
4. **Sticky session**: WebSocket thuần **không cần**, vì một kết nối nằm trên một TCP connection. Socket.IO polling thì **cần** (nhiều HTTP request phải về cùng server).
5. **Rate limit và ticket** phải dùng store chung (Redis) nếu muốn đúng trên nhiều server. Rate limit theo connection như hiện tại vẫn đúng vì connection thuộc một server.
6. **Sharding** khi fan-out quá lớn: client BTC vào nhóm server A, client SOL vào nhóm B.
7. **Deploy**: drain (ngừng nhận kết nối mới, đóng 1001 dần dần, có jitter) để 10 000 client không reconnect cùng một giây (thundering herd, Lesson 04).

### Review kiến trúc cuối (Lesson 14)

```text
                     ┌─────────────── apps/web (React + Vite) ───────────────┐
                     │ components ← selectors ← Zustand stores (L07)        │
                     │                    ↑ flush rAF/throttle (L09)         │
                     │ StreamSync: seq, gap, RESYNC, snapshot (L05, L06)     │
                     │ ConnectionManager: backoff+jitter, heartbeat (L04)    │
                     │ WsClient + zod parse (L01, L02)   REST clients (L06, L12)
                     │ Canvas chart rAF (L11), virtualized lists (L10)       │
                     └───────────┬──────────────────────────┬────────────────┘
                          WebSocket /ws                   REST /api
                     ┌───────────▼──────────────────────────▼────────────────┐
                     │ apps/api (NestJS)                                      │
                     │ ws-adapter: Origin, maxPayload (L14)                   │
                     │ RealtimeGateway: rate limit (L14) → zod → CommandHandler│
                     │ ClientConnection: slow consumer (L14), heartbeat (L04) │
                     │ MarketEventPublisher + ring buffer (L03, L05)          │
                     │ OrdersService, TransactionsService (L06, L12) ─► Postgres
                     │ ServerMetrics /api/metrics, /api/health/ready (L14)    │
                     └───────────────────────────────────────────────────────┘
                                packages/shared: zod contracts (L02)
```

Những điểm đã làm đúng: contract chung + validate ở biên; REST snapshot + WS incremental; seq có thể kiểm tra; bốn tần suất tách rời; transport tách khỏi state.

Những điểm còn thiếu cho production thật: auth và phân quyền theo user (ORDER/TRANSACTION đang broadcast cho mọi connection); TLS (`wss://`); seq do một nguồn duy nhất cấp và epoch; persistence cho order book/market (đang trong RAM); log có cấu trúc (JSON) + trace id; metrics theo Prometheus; alert; load test.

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

Lesson 14 (app chính):

| File                                                      | Nội dung                                                                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `packages/shared/src/protocol/server-events.ts`           | `ErrorCodeSchema` thêm `RATE_LIMITED`                                                          |
| `packages/shared/src/rest/server-metrics.ts`              | `ServerMetricsResponseSchema`, `ReadinessResponseSchema`                                       |
| `apps/api/src/realtime/token-bucket.ts`                   | `TokenBucket(capacity, refillPerSecond, now)`: refill lười theo thời gian trôi, không có timer |
| `apps/api/src/realtime/origin.ts`                         | `allowedOrigins()` (env `ALLOWED_ORIGINS`, mặc định `localhost:5173`), `isAllowedOrigin`       |
| `apps/api/src/realtime/ws-adapter.ts`                     | `GuardedWsAdapter`: `verifyClient` kiểm Origin, `maxPayload` 16 KB, `maxSendBufferSize` 8 MB   |
| `apps/api/src/realtime/client-connection.ts`              | `rateLimit()` → `allow / reject-first / reject / close`; `sendFrame` bỏ > 1 MB, cắt > 8 MB     |
| `apps/api/src/realtime/realtime.gateway.ts`               | rate limit trước parse; đếm frame vào, frame bị từ chối                                        |
| `apps/api/src/observability/server-metrics.ts`            | counter + rate/giây + `monitorEventLoopDelay`; `snapshot()` chỉ tính khi có người hỏi          |
| `apps/api/src/observability/metrics.controller.ts`        | `GET /api/metrics`                                                                             |
| `apps/api/src/health/readiness.controller.ts`             | `GET /api/health/ready`: `SELECT 1` với timeout 1 s, 503 khi DB chết                           |
| `apps/web/src/api/server-metrics.ts`                      | REST client, validate bằng schema chung                                                        |
| `apps/web/src/features/connection/ServerMetricsPanel.tsx` | poll 2 s, bảng metrics server                                                                  |
| `apps/web/src/features/connection/ConnectionControls.tsx` | `AbuseControls`: nút "Spam 60 / 200 commands" (`realtime.spamCommands`)                        |

Lesson 13 (demo Socket.IO):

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

### Rate limit: một lệnh = một token (Lesson 14, `apps/api/src/realtime/client-connection.ts`)

```ts
rateLimit(): RateVerdict {
  if (this.commands.take()) {
    this.rejectedStreak = 0;
    return 'allow';
  }
  this.rejectedStreak += 1;
  if (this.rejectedStreak >= RATE_LIMIT_CLOSE_AFTER) return 'close';
  return this.rejectedStreak === 1 ? 'reject-first' : 'reject';
}
```

`TokenBucket` không có `setInterval`: mỗi lần `take()` nó cộng `(now - last) / 1000 * refillPerSecond` token, tối đa `capacity`. Connection rảnh không tốn gì. Đồng hồ được inject (`now`) nên test không cần chờ thật.

### Slow consumer (Lesson 14)

```ts
sendFrame(frame: string): void {
  if (this.socket.readyState !== WebSocket.OPEN || !this.withinHardLimit()) return;
  if (this.socket.bufferedAmount > SLOW_DROP_BYTES) {
    // Lesson 14: a stream frame, so it can be dropped: the client's seq check will notice.
    this.observer.dropped();
    return;
  }
  this.socket.send(frame);
  this.observer.sent(frame.length);
}
```

`ConnectionObserver` là interface nhỏ, `ServerMetrics` cài nó. `ClientConnection` không phụ thuộc vào class metrics, và test truyền `vi.fn()`.

### Origin trước khi có socket (Lesson 14, `apps/api/src/realtime/ws-adapter.ts`)

```ts
class GuardedWsAdapter extends WsAdapter {
  override create(port: number, options?: CreateOptions) {
    return super.create(port, {
      ...options,
      verifyClient: (info: VerifyInfo) => {
        const ok = isAllowedOrigin(info.origin, origins);
        if (!ok) metrics().originRejection();
        return ok;
      },
    });
  }
}
```

Đặt ở adapter, không ở `@WebSocketGateway({ verifyClient })`: decorator chạy lúc import file, còn adapter được tạo trong `main.ts` và trong test, nên test truyền được allowlist riêng.

### Metrics dạng Prometheus (để tham khảo, repo chỉ trả JSON)

```text
# HELP ws_connections Open WebSocket connections
# TYPE ws_connections gauge
ws_connections 3
# HELP ws_frames_out_total Frames sent to clients
# TYPE ws_frames_out_total counter
ws_frames_out_total 1834221
# HELP ws_slow_dropped_total Stream frames dropped for slow clients
# TYPE ws_slow_dropped_total counter
ws_slow_dropped_total 497
# HELP nodejs_eventloop_lag_p99_seconds Event loop lag p99
# TYPE nodejs_eventloop_lag_p99_seconds gauge
nodejs_eventloop_lag_p99_seconds 0.0162
```

Prometheus muốn **counter thô** (tổng), không muốn rate: nó tự tính `rate(ws_frames_out_total[1m])`. Rate/giây trong JSON của ta chỉ để panel debug đọc cho dễ.

## Common mistakes

- Nghĩ Socket.IO "là WebSocket" rồi nối `new WebSocket('ws://…/socket.io')` và thấy toàn frame `0{…}`, `2` lạ.
- Tin `ClientToServerEvents` là validate. Nó chỉ là type, payload từ client vẫn là bất cứ thứ gì.
- Quên join lại room sau phiên mới, nên reconnect "thành công" mà không còn dữ liệu chảy về (test "rooms are gone").
- Dùng `emit` cho lệnh tiền mà không biết về send buffer: lệnh tới muộn.
- `emit` có callback mà không `timeout()`: callback chờ mãi, UI kẹt ở "đang gửi…".
- Coi `connectionStateRecovery` là đảm bảo giao: rớt lâu hơn cửa sổ hoặc server restart là mất, mà không có báo.
- Chạy nhiều server Socket.IO sau load balancer không có sticky session: polling gửi request vào server không biết `sid`, báo lỗi "Session ID unknown" (Lesson 14).
- Để mặc định `transports: ['polling', 'websocket']` dù không cần: mỗi kết nối tốn thêm vài HTTP request trước khi upgrade.
- **(Lesson 14)** Tin rằng CORS bảo vệ WebSocket. Không. Phải tự kiểm Origin.
- **(Lesson 14)** Kiểm Origin bằng `includes`/`startsWith`: `https://app.example.evil.com` lọt qua. So sánh **chính xác** cả scheme, host, port.
- **(Lesson 14)** Coi Origin check là auth. Bot không phải trình duyệt gửi Origin gì cũng được, hoặc không gửi.
- **(Lesson 14)** Để `maxPayload` mặc định của `ws` (100 MB): một client gửi frame 100 MB là server `JSON.parse` 100 MB trên event loop.
- **(Lesson 14)** Trả lời từng frame bị rate limit: kẻ spam được nhân đôi traffic.
- **(Lesson 14)** Rate limit **sau** khi parse: CPU đã bị tiêu.
- **(Lesson 14)** Bỏ qua `bufferedAmount`: một client 3G làm RAM server phình đến chết.
- **(Lesson 14)** Bỏ frame mà protocol không có seq: client sai dữ liệu mà không biết.
- **(Lesson 14)** Health check gọi DB và để orchestrator restart khi fail: DB chết kéo theo api restart loop.
- **(Lesson 14)** Health check không có timeout: DB treo thì load balancer chờ 30 s.
- **(Lesson 14)** `/metrics` public trên Internet: lộ số người dùng, tải server.
- **(Lesson 14)** Đặt JWT dài hạn vào URL WebSocket: token nằm trong access log của proxy.
- **(Lesson 14)** Tính trung bình độ trễ thay vì p99.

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

Lesson 14, đo thật trên máy dev:

- `GET /api/metrics`: `perSecond.framesOut` ≈ 1049 khi rate 1000 msg/s với 1 client đăng ký cả 3 symbol (thêm frame control, order book…).
- Client ngừng đọc (`socket._socket.pause()`) ở 1000 msg/s: sau ~8-12 s server đã **bỏ 497 frame** (bufferedAmount vượt 1 MB, sau khi buffer TCP của hệ điều hành đầy). Rồi heartbeat (Lesson 04) cắt client trước khi chạm 8 MB, vì client không đọc thì cũng không trả pong.
- Event loop lag trên Windows: p50 ≈ 15 ms, p99 ≈ 16 ms dù server rảnh. Đó là độ phân giải timer của Windows (~15.6 ms), không phải server bận. Trên Linux số này thường < 1 ms. Luôn so sánh với baseline của chính máy đó.
- Đếm metrics trên hot path là phép cộng số nguyên. `frame.length` thay vì `Buffer.byteLength` vì JSON của ta là ASCII (một ký tự = một byte), rẻ hơn.
- `snapshot()` chỉ chạy khi có người gọi `/api/metrics` (2 s một lần từ panel).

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
11. **(L14)** Liveness khác readiness thế nào? Vì sao readiness fail không nên restart process?
12. **(L14)** CSWSH là gì? Vì sao CORS không chặn được? Chặn bằng gì?
13. **(L14)** Token bucket hoạt động thế nào? Burst và refill khác nhau ra sao? So với fixed window counter?
14. **(L14)** Client đọc chậm thì server nên làm gì? Vì sao bỏ frame an toàn trong app này nhưng không an toàn ở app khác?
15. **(L14)** Event loop lag là gì, đo bằng gì, và vì sao nó là con số đầu tiên khi "giá bị trễ"?
16. **(L14)** Xác thực WebSocket trong trình duyệt thế nào khi không gắn được header `Authorization`?
17. **(L14)** Scale server WebSocket lên 3 instance: seq, replay buffer, rate limit phải đổi gì?
18. **(L14)** Vì sao p99 quan trọng hơn trung bình?

## Things I should remember

- Socket.IO = protocol riêng (Engine.IO + Socket.IO) trên WebSocket hoặc polling. Không tương thích với WebSocket thuần.
- Nó tiết kiệm Lesson 01–04 (reconnect, heartbeat, room, ack), không tiết kiệm Lesson 05–06 (seq, gap, snapshot).
- Mặc định at-most-once. Recovery chỉ cho rớt ngắn, và không báo khi thất bại.
- Offline `emit` bị buffer: lệnh tiền phải kiểm `connected`, hoặc server từ chối lệnh cũ.
- Types không phải validation.
- Chọn Socket.IO khi cần nhanh, client chỉ là web, mạng có thể chặn WebSocket, dữ liệu không phải tiền (chat, thông báo, presence).
- **(L14)** Bảo vệ ở biên theo thứ tự rẻ → đắt: Origin → `maxPayload` → rate limit → parse.
- **(L14)** WebSocket không có CORS. Kiểm Origin chính xác, và vẫn cần auth.
- **(L14)** Client chậm: bỏ frame có seq, cắt khi quá xa. Không bao giờ buffer vô hạn.
- **(L14)** Liveness = còn sống, readiness = làm được việc. Readiness có timeout.
- **(L14)** Metrics: counter trên hot path, tính toán khi có người hỏi. Xem p99, không xem trung bình.
- **(L14)** Nhiều server: một nguồn seq, replay dùng chung hoặc nhân bản, epoch khi reset.

## Exercises

1. Chạy `pnpm demo:socketio`, mở thêm terminal chạy `pnpm --filter @fintech/socketio-demo frames`. Chỉ vào từng frame và nói tên của nó.
2. Trong `client.ts`, bật `transports: ['polling']`. Chạy client, xem server log, và đếm request trong một giây (gợi ý: thêm log vào `io.engine.on('connection')` hoặc dùng proxy).
3. Sửa `client.ts` để **không** gửi lệnh khi `!socket.connected` (báo lỗi cho người dùng). Rồi làm cách thứ hai: server từ chối lệnh có `Date.now() - createdAt > 1000`. So sánh hai cách.
4. Thêm `seq` vào `PriceTick` ở server (một counter cho mỗi room) và một `resync` có ack trả về tick từ một ring buffer. Bạn vừa viết lại Lesson 05 trên Socket.IO: phần nào Socket.IO giúp, phần nào không?
5. Đặt `recoveryMs: 2000`, chạy client, tắt server rồi bật lại trong 1 s. `recovered` là gì? Vì sao? (Gợi ý: phiên nằm trong bộ nhớ process.)
6. Chạy hai server demo ở cổng 3001 và 3002 sau một proxy round-robin không có sticky session, với transport polling. Ghi lại lỗi thấy được.
7. **(L14)** Mở app, bấm "Spam 200 commands". Xem log (ERROR RATE_LIMITED, rồi close 1008, rồi reconnect) và bảng Server (Rate limited, closes). Rồi bấm "Spam 60": vì sao không bị đóng?
8. **(L14)** Trong DevTools console của một tab `http://127.0.0.1:5174` (hay bất kỳ trang nào khác), chạy `new WebSocket('ws://localhost:4000/ws')`. Quan sát lỗi và cột "Origin rejected".
9. **(L14)** Thêm vào `MarketEventPublisher` một vòng lặp bận 200 ms mỗi giây (`while (Date.now() < t + 200)`). Xem event loop lag p99 và độ trễ giá trên UI.
10. **(L14)** `docker compose stop` rồi gọi `/api/health` và `/api/health/ready`. So sánh status code.
11. **(L14)** Viết `GET /api/metrics/prometheus` trả dạng text như ví dụ trên.
12. **(L14)** Cài đặt ticket một lần: `POST /api/ws-ticket` + kiểm trong `verifyClient`. Ticket dùng lại lần hai phải bị 401.
