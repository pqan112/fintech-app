# Sequence numbers, gap detection, replay

> Lesson 05 viết toàn bộ doc này. **Lesson 06:** `MARKET_SNAPSHOT` qua WebSocket đã bị xoá. Khi replay không được, server trả `REPLAY_UNAVAILABLE` và client lấy snapshot qua REST, xem [05-rest-websocket-sync](05-rest-websocket-sync.md). Các đoạn bên dưới nhắc `MARKET_SNAPSHOT` mô tả trạng thái của Lesson 05.

## Thuật ngữ (đọc trước)

Envelope, `requestId` và discriminated union đã được giải thích trong [02-message-protocol](02-message-protocol.md). RESYNCING, stale, dispose và fake timers có trong [03-reconnection](03-reconnection.md).

- **Stream (luồng)**: một dãy event có thứ tự riêng và bộ đếm riêng. Repo có hai loại:
  - `control`: theo từng connection;
  - `market:BTCUSDT`: theo từng symbol, dùng chung cho mọi client.
- **seq (sequence number, số thứ tự)**: số server gán cho mỗi event **trong một stream**: 1, 2, 3… Giống số trang sách: đang ở trang 102 mà lật sang 104 là biết mất trang 103.
- **Gap (lỗ hổng)**: chờ seq 103 nhưng nhận 104. Event 103 đã mất ở đâu đó.
- **Duplicate (bản trùng)**: nhận một seq đã áp dụng rồi, hoặc cũ hơn. Gặp nó thì bỏ qua.
- **Idempotent**: làm một lần hay nhiều lần, kết quả vẫn như nhau.
  - Ví dụ: "đặt số dư = 100" là idempotent. "Cộng 100 vào số dư" thì không.
  - Bỏ qua seq cũ biến mọi event thành idempotent ở phía client.
- **Monotonic (đơn điệu tăng)**: chỉ tăng, không bao giờ giảm hay lặp lại.
- **Ring buffer (bộ đệm vòng)**: mảng có kích thước cố định. Khi đầy, phần tử mới ghi đè phần tử cũ nhất. Giống camera an ninh chỉ giữ 24 giờ gần nhất.
- **Replay (phát lại)**: client hỏi "gửi lại cho tôi từ seq 103", server lấy các frame đó từ ring buffer ra gửi lại.
- **Snapshot (ảnh chụp)**: toàn bộ trạng thái hiện tại (giá, order book), kèm seq mà nó phản ánh tới. Dùng khi các event cần thiếu đã bị ghi đè khỏi buffer.
- **Last-value cache**: server giữ giá trị **mới nhất** của mỗi symbol (quote, book) để dựng snapshot ngay, không phải tính lại từ đầu.
- **Resync (đồng bộ lại)**: đưa client về trạng thái khớp server, bằng replay hoặc snapshot. Lesson 04 dùng từ này cho subscription. Ở Lesson 05 nó là **dữ liệu**.
- **Epoch (kỷ nguyên)**: id của một lần chạy server (`randomUUID()` lúc khởi động). Server restart thì seq đếm lại từ 1, và epoch đổi để client biết điều đó.
- **Pending / held (đang giữ)**: frame live đến **sau** chỗ hổng. Client giữ chúng lại, chưa áp dụng, cho tới khi lấp xong hổng.
- **Byte-identical**: giống nhau từng byte. Frame replay chính là chuỗi JSON đã gửi lần đầu, không phải một bản dựng lại.
- **Fault injection**: cố ý gây lỗi (mất, trễ) để kiểm tra phần xử lý lỗi. Repo dùng `FaultInjector`.
- **Reorder (đảo thứ tự)**: frame gửi trước lại tới sau.

## What I learned

- TCP không làm mất frame **trong một socket**. Nhưng khi socket chết, mọi event bắn ra giữa lúc nó chết và lúc socket mới mở đều mất. Không có seq thì client **không biết** mình đã mất gì.
- seq phải gắn với **stream**, không gắn với connection. Seq theo connection chết cùng socket, nên không thể nói "gửi lại từ 103" trên socket mới.
- Client chỉ cần một luật: `seq === last + 1` thì áp dụng, `seq <= last` thì bỏ qua, `seq > last + 1` thì là gap.
- Phục hồi có hai tầng: **replay** (rẻ, đầy đủ, nhưng chỉ khi còn trong buffer), và **snapshot** (luôn làm được, nhưng mất lịch sử ở giữa).
- Replay không cần code riêng ở client. Frame replay đi qua **đúng cùng một** đường `check → apply`, nên trùng bị bỏ và hổng được lấp tự động.

## Why this matters in Fintech

- Mất một `ORDER_UPDATED (FILLED)` thì UI vẫn báo lệnh đang mở. User huỷ một lệnh đã khớp, hoặc đặt lại lần hai.
- Áp dụng trùng một `TRANSACTION_CREATED` thì số dư bị trừ hai lần. Bỏ qua seq cũ (idempotent apply) chặn được lỗi này.
- Order book dạng **diff** ("mức 90000 giảm 0.5 BTC") mà mất một diff thì sai **vĩnh viễn**, vì không frame sau nào sửa lại. Các sàn thật (feed depth của Binance, channel `level2` của Coinbase) đều có update id hoặc sequence và yêu cầu client resync khi thấy hổng. Repo đang gửi book dạng snapshot (Lesson 03), nên lỗi này ít đau hơn. Lý do seq vẫn cần là trade và order.
- Kiểm toán: "client đã thấy những gì, theo thứ tự nào" chỉ trả lời được khi mọi event có số thứ tự.
- FIX, giao thức giữa các sàn và các broker, có `MsgSeqNum` và `ResendRequest`. Đó chính là ý tưởng của bài này, có từ những năm 90.

## Core concept

### Hai loại stream

| Stream            | Đánh số ở đâu                            | Phạm vi                  | Replay? | Event                                              |
| ----------------- | ---------------------------------------- | ------------------------ | ------- | -------------------------------------------------- |
| `control`         | `ClientConnection.send`                  | một socket, bắt đầu từ 1 | không   | WELCOME, SUBSCRIBED, PONG, ERROR, REPLAY_COMPLETE… |
| `market:<SYMBOL>` | `MarketStream.append` (gọi từ publisher) | toàn cục, mọi client     | **có**  | PRICE_UPDATE, TRADE_CREATED, ORDER_BOOK_UPDATE     |

Schema ép mỗi type thuộc đúng stream của nó. Ví dụ `PRICE_UPDATE` với `stream: "control"` bị từ chối ngay ở boundary.

### Luật của client (`SequenceTracker.check`)

```text
last applied = 102
  seq 103          → in-order  → áp dụng, last = 103
  seq 102, 90      → duplicate → bỏ qua (idempotent)
  seq 104          → GAP: "Expected 103, Received 104, GAP DETECTED"
  chưa biết stream → first     → nhận làm điểm bắt đầu
```

### Phục hồi

```text
client                                         server (MarketStream BTCUSDT, buffer 2000)
  ... 101, 102, [103 mất], 104 ─────────────────
  GAP → giữ 104, RESYNC {fromSeq:103} ──────────►  103 còn trong buffer?
                                                    có  → gửi lại 103, 104, 105 (cùng bytes)
  ◄────────────── 103 104 105 + REPLAY_COMPLETE      + REPLAY_COMPLETE {103..105}
  103 áp dụng → xả 104 đang giữ → 104 (replay) trùng → bỏ → 105 áp dụng → LIVE

                                                    không (bị ghi đè) → MARKET_SNAPSHOT {seq: 160, quote, book}
  ◄──────────────────────── MARKET_SNAPSHOT
  thay quote/book, last = 160, bỏ frame đang giữ ≤ 160 → LIVE
```

### Reconnect không cần code riêng

seq của market stream là toàn cục, nên frame đầu tiên trên socket mới **tự** lộ ra chỗ hổng. Ví dụ: last = 1022, frame mới là 1351, nên gap được phát hiện và RESYNC được gửi từ 1023. Lesson 04 lo khôi phục subscription. Lesson 05 lo khôi phục dữ liệu.

### Epoch

Server restart thì seq đếm lại từ 1. Client vẫn nhớ "last 5000", nên sẽ coi seq 1…5000 mới là **duplicate** và bỏ hết: UI đứng yên, không có lỗi nào. `WELCOME.epoch` đổi thì client reset mọi stream.

## Architecture

```text
SERVER
MockMarketDataProvider ──MarketEvent──► MarketEventPublisher.publish
                                         └─► MarketStream(symbol).append
                                               seq += 1
                                               JSON.stringify MỘT lần ─► RingBuffer<string>(2000)
                                               last-value cache (quote, book)
                                         └─► subscribersOf(symbol) ─► connection.sendFrame(frame)

RESYNC ─► CommandHandler ─► publisher.resync ─┬─ replayFrom(fromSeq) ≠ null ─► sendFrame × n + REPLAY_COMPLETE
                                               └─ null ───────────────────────► MARKET_SNAPSHOT

CLIENT
WsClient ─► ConnectionManager ─► FaultInjector ─► StreamSync ─► useConnection (switch → setState)
            (lifecycle, L04)     (debug: drop/   (SequenceTracker,
                                   delay)          pending, RESYNC)
```

- Transport (`WsClient`), lifecycle (`ConnectionManager`) và đúng thứ tự (`StreamSync`) là ba lớp riêng. Mỗi lớp test riêng được.
- `StreamSync` gửi RESYNC qua `manager.send`, nên RESYNC cũng có `requestId` như mọi command khác.

## Implementation

### Shared

- `packages/shared/src/protocol/streams.ts`: `ControlStreamSchema`, `MarketStreamSchema` (dùng `z.templateLiteral`), `marketStream(symbol)`.
- `server-events.ts`:
  - envelope thêm `stream`; helper `controlEvent` / `marketEvent` gắn stream theo type;
  - event mới `REPLAY_COMPLETE` và `MARKET_SNAPSHOT`; `WELCOME.epoch`;
  - type `MarketStreamEvent`, `ControlEventType` và guard `isMarketStreamEvent`.
- `client-commands.ts`: `RESYNC { symbol, fromSeq }`.

### Api

- `apps/api/src/realtime/ring-buffer.ts`: `RingBuffer<T>`, `push` O(1), `sliceFrom(index)`.
- `apps/api/src/realtime/market-stream.ts`: một stream. `append` (đánh số, serialize, lưu buffer, cache), `replayFrom`, `snapshot`.
- `market-event-publisher.ts`:
  - `epoch`, `Map<symbol, MarketStream>`, `REPLAY_BUFFER_SIZE = 2000`;
  - `publish` serialize một lần cho mọi subscriber;
  - `resync` trả lời RESYNC.
- `client-connection.ts`:
  - `send` chỉ nhận `ControlEventType`: gửi `PRICE_UPDATE` qua đây là lỗi compile;
  - `sendFrame(frame)` cho frame đã đánh số sẵn.
- `command-handler.ts`: `case 'RESYNC'`. `realtime.gateway.ts`: WELCOME có `epoch`.

### Web

- `apps/web/src/realtime/sequence-tracker.ts`: `check` (thuần, không đổi state) và `advance`, `reset`.
- `apps/web/src/realtime/stream-sync.ts`: trạng thái `LIVE` / `RECOVERING` mỗi stream, `pending`, `requestId` đang chờ, `connectionLost()`, xử lý epoch, notice (gap, duplicate, replayed, snapshot) và stats.
- `apps/web/src/realtime/fault-injector.ts`:
  - drop 5% frame market;
  - giữ 10% frame market trong 0–500 ms (gây reorder);
  - không đụng frame control.
- `useConnection.ts`:
  - nối pipeline; `connectionLost()` khi RECONNECTING / DISCONNECTED;
  - `MARKET_SNAPSHOT` thay quote/book;
  - stats copy vào React mỗi 250 ms.
- `ConnectionPanel.tsx`: nút **Drop Messages** / **Delay Messages**, bộ đếm gaps / duplicates / replays / snapshots, bảng stream (status, last seq, held).

## Important code

Đánh số và lưu frame **một lần**, ở server (`apps/api/src/realtime/market-stream.ts`):

```ts
append(event: MarketEvent): string {
  this.seq += 1;
  const frame = JSON.stringify({
    type: event.type,
    stream: marketStream(this.symbol),
    seq: this.seq,
    timestamp: this.now().toISOString(),
    payload: event.payload,
  });
  this.buffer.push(frame);
  ...
}

replayFrom(fromSeq: number): string[] | null {
  if (fromSeq < this.oldestSeq || fromSeq > this.seq + 1) return null;
  return this.buffer.sliceFrom(fromSeq - this.oldestSeq);
}
```

Hàm trả `null` thay vì một replay thiếu. Replay thiếu tệ hơn không có gì, vì client sẽ tin là mình đã đủ.

Replay chạy **đồng bộ**, nên không frame live nào chen được vào giữa (`market-event-publisher.ts`):

```ts
const frames = stream.replayFrom(fromSeq);
if (frames) {
  for (const frame of frames) connection.sendFrame(frame);
  connection.send('REPLAY_COMPLETE', { requestId, symbol, fromSeq, toSeq: stream.lastSeq });
  return;
}
connection.send('MARKET_SNAPSHOT', { requestId, symbol, ...stream.snapshot() });
```

Một luật cho mọi frame market ở client (`apps/web/src/realtime/stream-sync.ts`):

```ts
switch (verdict.kind) {
  case 'first':
  case 'in-order':
    this.apply(event);
    if (state.status === 'RECOVERING') this.drainPending(symbol);
    return;
  case 'duplicate':
    this.counters.duplicates += 1; ...
    return;
  case 'gap':
    this.hold(symbol, event);
    if (state.status === 'LIVE') { this.counters.gaps += 1; this.requestResync(symbol, verdict.expected); ... }
    return;
}
```

Snapshot cũ (sai `requestId`) **không bao giờ** được áp dụng, vì nó có thể kéo view lùi về một trạng thái cũ hơn:

```ts
if (state.requestId !== requestId) return;
```

## Common mistakes

- **seq theo connection rồi đòi replay.** Socket mới bắt đầu lại từ 1, nên không biết "103" của socket cũ là gì.
- **Áp dụng frame tới sau chỗ hổng.** Kết quả là state sai thứ tự (ví dụ trade 104 hiện trước 103). Phải giữ lại cho tới khi lấp xong hổng.
- **Gửi RESYNC cho mọi frame sau chỗ hổng.** Ở 1000 msg/s đó là hàng trăm request mỗi giây. Chỉ gửi khi đang `LIVE`, còn `RECOVERING` thì chỉ giữ frame lại.
- **Replay một phần.** Buffer đã ghi đè 103–110 mà server vẫn gửi 111+ thì client tưởng đã đủ. Hãy trả `null` và chuyển sang snapshot.
- **Quên epoch.** Server restart, seq về 1, client bỏ hết vì tưởng là duplicate. UI đứng yên mà không có lỗi nào.
- **Áp dụng snapshot cũ.** Snapshot của một request trước tới muộn và kéo giá lùi lại.
- **Giữ `pending` qua reconnect.** Request của socket cũ không bao giờ có trả lời. `connectionLost()` phải xoá nó, nhưng **giữ** lastSeq.
- **Tin rằng TCP đủ.** TCP chỉ bảo đảm thứ tự trong một socket. Reconnect, nhiều server phía sau load balancer, hay một bug ở server đều có thể gây hổng.

## Performance considerations

- Serialize **một lần** mỗi event (`MarketStream.append`), không phải một lần cho mỗi subscriber. Với 1000 client, đó là 1 lần `JSON.stringify` thay vì 1000 lần.
- Buffer lưu chuỗi đã serialize, nên replay chỉ là `socket.send(string)`, không phải dựng lại.
- `RingBuffer.push` là O(1). `Array.shift()` thì O(n), vì nó dời mọi phần tử.
- Bộ nhớ có giới hạn: 3 symbol × 2000 frame × khoảng 200–600 byte, tức vài MB. Buffer càng lớn thì cửa sổ replay càng dài, đổi lại tốn RAM.
- Client giới hạn `MAX_PENDING = 5000` frame. Vượt mức đó thì bỏ hết phần đang giữ: replay/snapshot sau đó vẫn tự lành.
- Stats được copy vào React mỗi 250 ms, không phải mỗi frame. Đây là bước đầu của tách "tần số mạng" khỏi "tần số render" (Lesson 07/09).
- Replay một lần 2000 frame có thể làm UI giật một nhịp. Lesson 09 (batching) xử lý việc này.

## Interview questions

1. Vì sao TCP đã bảo đảm thứ tự mà app vẫn cần seq?
2. seq nên theo connection hay theo stream? Đánh đổi là gì?
3. Client nhận 101, 102, 104, 103, 105. Mô tả chính xác từng bước client làm.
4. Replay và snapshot khác nhau thế nào? Khi nào phải dùng snapshot? Snapshot làm mất gì?
5. Vì sao server trả `null` thay vì replay phần còn lại khi buffer đã ghi đè một phần?
6. Server restart thì seq của client ra sao? Bạn xử lý thế nào?
7. "Idempotent apply" nghĩa là gì? Cho ví dụ fintech khi thiếu nó.
8. Chọn kích thước ring buffer thế nào? Tính cửa sổ replay ở 1000 msg/s.
9. Order book dạng diff khác dạng snapshot thế nào khi mất một frame?

## Things I should remember

- Một stream thì một bộ đếm. Không bao giờ so seq giữa hai stream, hay giữa hai epoch.
- `seq === last + 1` thì apply, `<=` thì bỏ, `>` thì gap. Mọi frame, kể cả frame replay, đi qua đúng luật này.
- Thứ tự phục hồi: replay (nếu còn trong buffer) → snapshot → REST (Lesson 06).
- Trade là **lịch sử**, quote/book là **trạng thái**. Snapshot khôi phục được trạng thái, còn lịch sử thì cần REST (Lesson 12).
- RESYNC/REPLAY_COMPLETE dùng `requestId`. Trả lời có `requestId` lạ là trả lời cũ: bỏ qua.

## Exercises

1. Trong `stream-sync.ts`, đổi `if (state.status === 'LIVE')` trong nhánh `gap` thành luôn gửi RESYNC. Bật Drop ở 1000 msg/s và đếm số RESYNC trong log. Test nào fail?
2. Đặt `REPLAY_BUFFER_SIZE = 50` (`market-event-publisher.ts`). Bật Drop ở 1000 msg/s: tỉ lệ replay/snapshot thay đổi ra sao? Vì sao?
3. Xoá kiểm tra `fromSeq > this.seq + 1` trong `MarketStream.replayFrom`. Viết test cho tình huống client gửi seq từ epoch cũ.
4. Xoá nhánh `WELCOME` trong `StreamSync.handle`, restart api trong khi web đang chạy. Bạn thấy gì trên bảng stream?
5. (Khó) Viết một test `StreamSync` ngẫu nhiên: sinh 1..1000, drop/reorder ngẫu nhiên, đóng vai server trả lời RESYNC từ một mảng. Khẳng định chuỗi đã apply luôn là 1..1000, không thiếu, không trùng.
