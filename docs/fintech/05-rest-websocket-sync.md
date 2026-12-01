# REST snapshot + WebSocket incremental updates

> Lesson 06 viết toàn bộ doc này. Lesson 12 (cursor pagination) sẽ thêm phần "lịch sử nhiều trang".

## Thuật ngữ (đọc trước)

Các thuật ngữ đã có ở doc trước thì chỉ link tới đó, không giải thích lại:

- seq, gap, duplicate, idempotent, snapshot, replay, epoch, pending: [04-sequence-and-replay](04-sequence-and-replay.md).
- Backoff và jitter: [03-reconnection](03-reconnection.md).
- Envelope và boundary validation: [02-message-protocol](02-message-protocol.md).

Thuật ngữ mới trong doc này:

- **REST**: kiểu API "hỏi, rồi nhận một câu trả lời" qua HTTP (`GET /api/orders`). Mỗi request đứng riêng, có status code, retry được, cache được.
- **Incremental update (cập nhật tăng dần)**: event chỉ chở **phần thay đổi**, ví dụ "order #7 vừa khớp thêm 0.1". Nó vô nghĩa nếu không có trạng thái gốc để áp vào.
- **Snapshot + incremental**: lấy toàn bộ trạng thái một lần (REST), sau đó chỉ nghe thay đổi (WebSocket). Ví dụ đời thường: photo nguyên cuốn sổ, rồi mỗi ngày chỉ chép thêm các dòng mới.
- **Race condition (tranh chấp thứ tự)**: kết quả phụ thuộc việc nào xong trước. Gọi REST rồi mới subscribe thì event xảy ra ở giữa sẽ rơi vào khe, và không ai báo lỗi.
- **Buffer (giữ tạm)**: event tới trong lúc chờ snapshot được giữ lại, chưa áp dụng. Repo dùng `pending` trong `StreamSync` và `buffer` trong `OrderSync`.
- **ORM (Object-Relational Mapper)**: thư viện dịch giữa object TypeScript và bảng SQL. Repo dùng **Prisma**: `prisma.order.findMany()` thay cho `SELECT * FROM orders`, và kết quả có type.
- **Schema Prisma**: file `schema.prisma` mô tả bảng, cột, quan hệ. Prisma sinh ra code TypeScript (Prisma Client) từ file này.
- **Migration**: file SQL có đánh số, ghi lại từng lần đổi cấu trúc bảng. Giống git cho cấu trúc DB.
  - `prisma migrate dev` tạo file mới và áp vào DB dev.
  - `prisma migrate deploy` chỉ áp các file đã có (dùng cho DB test và production).
- **Driver adapter**: Prisma 7 không tự nói chuyện với Postgres. Nó đi qua driver `pg` (gói `@prisma/adapter-pg`).
- **Connection pool**: vài kết nối TCP tới DB được giữ mở và dùng lại. Mở kết nối mới cho mỗi query rất tốn (TCP, xác thực).
- **Transaction**: nhóm câu SQL "hoặc tất cả, hoặc không gì cả" (`BEGIN … COMMIT`). Lỗi giữa chừng thì `ROLLBACK`, như chưa từng xảy ra.
- **Commit**: thời điểm thay đổi của transaction trở nên thật và người khác nhìn thấy được.
- **Isolation level (mức cô lập)**: một transaction "nhìn thấy" thay đổi của transaction khác tới đâu.
  - **READ COMMITTED** (mặc định của Postgres): mỗi câu SELECT thấy dữ liệu mới nhất **lúc câu đó chạy**. Hai câu SELECT có thể thấy hai thời điểm khác nhau.
  - **REPEATABLE READ**: cả transaction thấy **một ảnh chụp duy nhất**, chụp lúc câu đầu tiên chạy. Giống chụp ảnh cả phòng thay vì chụp từng người vào những lúc khác nhau.
- **BIGSERIAL / sequence của Postgres**: cột tự tăng 1, 2, 3… Postgres không bao giờ cấp lại một số đã dùng, kể cả khi transaction rollback. Vì vậy dãy số **có thể có lỗ**.
- **Decimal (NUMERIC)**: kiểu số thập phân chính xác trong DB (`NUMERIC(20, 8)`: 20 chữ số, 8 sau dấu phẩy). Trong TS nó là `Prisma.Decimal` (thư viện decimal.js), với `0.1 + 0.2 = 0.3` đúng tuyệt đối.
- **Full-state event**: event chở **toàn bộ** đối tượng sau thay đổi (`ORDER_UPDATED` = cả order). Ngược với **delta event** ("cộng thêm 0.1"). Full-state thì áp dụng hai lần vẫn đúng.
- **Version (phiên bản dòng)**: số tăng 1 mỗi lần một order thay đổi. Client chỉ thay một dòng bằng bản có version **lớn hơn**.
- **AbortController**: API của trình duyệt để huỷ một `fetch` đang chạy. Repo dùng nó để biết một response đã "cũ" chưa.
- **Docker Compose**: file `docker-compose.yml` mô tả container cần chạy. Ở đây là một Postgres: `docker compose up -d`.
- **Volume**: ổ đĩa của container. Dữ liệu còn nguyên khi container restart, chỉ mất khi chạy `docker compose down -v`.

## What I learned

- Client state = **REST snapshot + các WS event có `seq > snapshot.seq`**. Snapshot nói "đây là toàn bộ sự thật tới seq N". WS chỉ cần chở phần sau N.
- Thứ tự bắt buộc: **subscribe trước, fetch sau, giữ event trong lúc chờ**. Ngược lại thì có khe hở không ai thấy.
- Một snapshot chỉ dùng được khi nó **cho biết seq của chính nó**. Không có seq thì không biết event nào đã nằm trong snapshot.
- Với dữ liệu trong DB, seq và dữ liệu phải được đọc **trong cùng một transaction REPEATABLE READ**. Nếu không, "orders" và "seq" có thể thuộc hai thời điểm khác nhau.
- Ghi vào DB trước, **chỉ publish sau COMMIT**. Publish trước thì có thể báo một thay đổi sau đó bị rollback.
- WebSocket không thay REST:
  - REST cho "toàn bộ sự thật lúc này": retry, cache, phân trang, kiểm quyền.
  - WS cho "cái gì vừa đổi".
- Mỗi loại dữ liệu chọn nơi lưu riêng:
  - market state nằm trong RAM, vì đổi 1000 lần/giây và mất đi cũng không sao;
  - order nằm trong Postgres, vì user không được phép mất nó.

## Why this matters in Fintech

- Mở app lúc 9h sáng: WS không biết bạn có 37 lệnh từ hôm qua. Thiếu snapshot thì danh sách lệnh và số dư đều sai.
- Khe hở giữa "fetch" và "subscribe" là lỗi kinh điển. Lệnh khớp đúng trong khe đó sẽ hiện "NEW" mãi mãi, và user có thể huỷ một lệnh đã khớp.
- Mọi sàn lớn dùng đúng pattern này cho order book. Tài liệu Binance "How to manage a local order book correctly" mô tả:
  1. mở WS depth stream và **buffer** event;
  2. gọi REST `/depth` để lấy `lastUpdateId`;
  3. bỏ event có id ≤ `lastUpdateId`, áp dụng phần còn lại.
- Seq nằm trong DB (không nằm trong RAM) nên **sống qua restart server**. Kiểm toán cũng trả lời được "thay đổi thứ 1234 là gì", vì bảng `order_events` giữ đủ.
- Số tiền là `NUMERIC` trong DB, `Prisma.Decimal` khi tính, string trên đường truyền. Không có chỗ nào dùng float.

## Core concept

### Dòng thời gian (orders)

```text
client                        server                                   Postgres
  │ WS open, WELCOME ◄──────── từ giờ mọi ORDER_UPDATED tới socket này
  │ OrderSync.start(): SYNCING
  │ GET /api/orders ─────────► BEGIN REPEATABLE READ
  │                              SELECT orders … LIMIT 50   ┐ cùng một
  │  ◄── ORDER_UPDATED 119 (giữ)  SELECT max(seq) = 120     ┘ ảnh chụp
  │  ◄── ORDER_UPDATED 120 (giữ) COMMIT
  │  ◄── ORDER_UPDATED 121 (giữ)
  │  ◄── { seq: 120, orders }
  │ orders = snapshot; lastSeq = 120
  │ bỏ 119, 120 (đã nằm trong snapshot), áp 121 → LIVE
  │  ◄── ORDER_UPDATED 122 → áp (122 = 121 + 1)
  │  ◄── ORDER_UPDATED 125 → GAP → SYNCING, GET /api/orders lại
```

### Luật của client

| Trạng thái  | Event tới           | Làm gì                                                                                   |
| ----------- | ------------------- | ---------------------------------------------------------------------------------------- |
| SYNCING     | bất kỳ              | giữ lại (buffer)                                                                         |
| snapshot về | —                   | thay toàn bộ state; `lastSeq = snapshot.seq`; bỏ buffer ≤ seq; áp phần > seq theo thứ tự |
| LIVE        | `seq = lastSeq + 1` | áp dụng                                                                                  |
| LIVE        | `seq ≤ lastSeq`     | duplicate, bỏ                                                                            |
| LIVE        | `seq > lastSeq + 1` | gap: market thì RESYNC (replay), orders thì lấy snapshot mới                             |

### Market và orders khác nhau ở đâu

|                   | `market:<SYMBOL>`                                     | `orders`                              |
| ----------------- | ----------------------------------------------------- | ------------------------------------- |
| State lưu ở       | RAM (`MarketStream`)                                  | Postgres (`orders`)                   |
| seq sinh ở        | bộ đếm trong RAM, kèm `epoch`                         | `order_events.seq` (BIGSERIAL)        |
| Restart server    | seq về 1, epoch đổi                                   | seq **chạy tiếp**                     |
| Gap               | RESYNC → replay; hết buffer thì REST snapshot         | REST snapshot luôn (không có replay)  |
| Snapshot khi nào  | SUBSCRIBED một stream chưa biết; `REPLAY_UNAVAILABLE` | mỗi WELCOME (mỗi socket mới); mỗi gap |
| Snapshot endpoint | `GET /api/market/snapshot?symbol=`                    | `GET /api/orders`                     |

### Vì sao WebSocket không thay REST

- **Bắt đầu**: WS chỉ biết "từ giờ trở đi". Trạng thái ban đầu phải lấy từ một chỗ trả lời được "tất cả, tính tới seq N".
- **Phục hồi**: replay buffer có giới hạn (2000 frame). Ngoài giới hạn đó, chỉ snapshot cứu được.
- **HTTP có sẵn nhiều thứ**: status code, retry, cache, CDN, phân trang (Lesson 12), auth middleware, log truy cập. Tự làm lại các thứ đó trên WS (Lesson 05 đã gửi snapshot qua WS) là dựng lại HTTP kém hơn.
- **Tải server**: snapshot lớn qua WS chiếm socket. Nó chặn các frame live phía sau (head-of-line blocking) và không cache được.

## Architecture

```text
Browser                                          apps/api
┌──────────────────────────────┐    REST     ┌─────────────────────────────────────────┐
│ StreamSync ── fetchMarketSnap ├───────────► │ MarketSnapshotController ─► publisher   │
│   (market:*)                  │             │   .snapshot(symbol) (RAM, epoch, seq)   │
│ OrderSync ─── fetchOrdersSnap ├───────────► │ OrdersController ─► OrdersService       │
│   (orders)                    │             │   .snapshot()  REPEATABLE READ ─► PG    │
│        ▲            ▲         │             │                                         │
│        │ market     │ orders  │    WS       │ MarketEventPublisher (market:*)         │
│ FaultInjector ◄── ConnectionManager ◄───────┤ OrderEventPublisher (orders, mọi socket)│
└──────────────────────────────┘             │   ▲ sau COMMIT                          │
                                             │ OrdersService.commit() ◄─ OrderSimulator│
                                             └─────────────────────────────────────────┘
                                                        Postgres (Docker, cổng 5433)
                                                        orders · order_events
```

Hướng phụ thuộc: `OrdersModule` → `RealtimeModule` (để publish), không bao giờ ngược lại. Nhờ vậy `RealtimeModule` không cần DB, và test WebSocket của nó chạy không cần Postgres.

## Implementation

| File                                                                      | Vai trò                                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `docker-compose.yml`, `docker/postgres/init/01-create-test-db.sql`        | Postgres 17, cổng host 5433, DB `fintech` + `fintech_test`                                 |
| `apps/api/prisma/schema.prisma`, `prisma.config.ts`, `prisma/migrations/` | model `Order`, `OrderEvent`                                                                |
| `apps/api/src/prisma/`                                                    | `PrismaService` (adapter `pg`, đóng pool khi shutdown)                                     |
| `apps/api/src/orders/orders.service.ts`                                   | ghi trong transaction, seq từ `order_events`, publish sau COMMIT, snapshot REPEATABLE READ |
| `apps/api/src/orders/order-simulator.ts`                                  | đặt, khớp, huỷ lệnh mỗi 1.5 s                                                              |
| `apps/api/src/orders/order-event-publisher.ts`                            | `ORDER_UPDATED` trên stream `orders`                                                       |
| `apps/api/src/realtime/market-snapshot.controller.ts`                     | `GET /api/market/snapshot`                                                                 |
| `apps/api/src/realtime/market-event-publisher.ts`                         | `resync()` trả `REPLAY_UNAVAILABLE` thay vì snapshot                                       |
| `packages/shared/src/protocol/order.ts`, `rest/`                          | `OrderSchema`, schema REST response                                                        |
| `apps/web/src/api/`                                                       | `getJson` + client REST, có validate                                                       |
| `apps/web/src/realtime/stream-sync.ts`                                    | thêm trạng thái `SYNCING`, REST snapshot                                                   |
| `apps/web/src/realtime/order-sync.ts`                                     | snapshot + incremental cho orders                                                          |

## Important code

### Ghi: một transaction, rồi mới publish (`apps/api/src/orders/orders.service.ts`)

```ts
private commit(change: (tx: Tx) => Promise<OrderRow | null>): Promise<OrderChange | null> {
  return this.serialise(async () => {
    const result = await this.prisma.$transaction(async (tx) => {
      const row = await change(tx);
      if (!row) return null;
      const order = toOrderDto(row);
      const event = await tx.orderEvent.create({
        data: { orderId: row.id, type: 'ORDER_UPDATED', payload: { ...order } },
      });
      return { seq: Number(event.seq), order };
    });
    if (result) for (const listener of this.listeners) listener(result); // sau COMMIT
    return result;
  });
}
```

- `serialise` cho các lần ghi chạy lần lượt. Nếu hai transaction chạy song song, cái lấy seq 8 có thể commit trước cái lấy seq 7, và client sẽ thấy 8 rồi mới tới 7.
- Đây là giải pháp cho **một process**. Nhiều instance api thì cần cách khác: một writer duy nhất, hoặc đọc bảng `order_events` theo seq (outbox pattern).

### Đọc: seq và dữ liệu cùng một ảnh chụp

```ts
const [rows, last] = await this.prisma.$transaction(
  [
    this.prisma.order.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit }),
    this.prisma.orderEvent.aggregate({ _max: { seq: true } }),
  ],
  { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
);
```

Test `a snapshot taken during writes is consistent` (`orders.service.spec.ts`) chứng minh điều này. Nó chụp 10 snapshot trong lúc 20 lần ghi đang chạy. Với mỗi snapshot, áp lại mọi thay đổi có `seq ≤ snapshot.seq` phải ra **đúng** danh sách order và version trong snapshot.

### Client: giữ, áp snapshot, xả buffer (`apps/web/src/realtime/order-sync.ts`)

```ts
handle(event: OrderStreamEvent): void {
  if (this.status !== 'LIVE' || this.lastSeq === null) {
    this.hold(event);            // SYNCING: chưa biết snapshot sẽ chứa tới đâu
    return;
  }
  ...
}

private applySnapshot(snapshot: OrdersSnapshotResponse): void {
  this.orders.clear();           // thay, không merge
  for (const order of snapshot.orders) this.orders.set(order.id, order);
  this.lastSeq = snapshot.seq;
  // bỏ buffer ≤ seq, áp phần > seq liên tục; còn lỗ → sync() lại
}
```

### Response cũ không bao giờ được áp

```ts
this.fetchSnapshot(symbol, controller.signal).then((snapshot) => {
  if (this.stateOf(symbol).fetch !== controller) return; // đã bị huỷ hoặc thay bằng request mới
  ...
});
```

Lesson 05 chặn snapshot cũ bằng `requestId`. Lesson 06 dùng chính `AbortController` của request làm "vé": chỉ response của request **mới nhất** được áp dụng.

## Common mistakes

- **Fetch trước, subscribe sau.** Event giữa hai bước bị mất, và không có lỗi nào hiện ra.
- **Snapshot không có seq.** Không biết event nào đã nằm trong snapshot, nên áp tất cả: thay đổi bị áp hai lần (với delta event thì sai số).
- **Đọc seq và dữ liệu bằng hai query ở READ COMMITTED.** Một commit chen vào giữa làm seq lệch với dữ liệu.
- **Publish trước COMMIT.** Client thấy một order mà transaction sau đó rollback.
- **Ghi song song mà không xếp hàng.** Thứ tự seq khác thứ tự publish, và client báo gap giả.
- **Merge snapshot vào state cũ thay vì thay thế.** Order đã bị xoá phía server vẫn nằm lại ở client.
- **Áp response của request cũ.** View bị kéo lùi về quá khứ.
- **Coi lỗ trong BIGSERIAL là lỗi server.** Rollback đốt số, nên lỗ là bình thường. Client coi nó như gap và lấy snapshot mới: đúng, chỉ tốn một request.
- **Lưu tiền bằng `float`/`double precision`.** Phải dùng `NUMERIC`. Repo dùng `toFixed()` khi xuất string, vì `toString()` của decimal.js có thể ra `1e-8`.

## Performance considerations

- Snapshot orders giới hạn 50 dòng mới nhất (`ORDERS_SNAPSHOT_LIMIT`). Lịch sử dài cần cursor pagination (Lesson 12).
- REPEATABLE READ trong Postgres rẻ: nó không khoá bảng, chỉ giữ một "ảnh chụp" MVCC (mỗi dòng có nhiều phiên bản, mỗi transaction đọc phiên bản hợp với ảnh của nó).
- `MAX_PENDING` (5000) và `MAX_BUFFERED` (1000) chặn bộ nhớ khi REST chậm. Tràn thì bỏ buffer: snapshot sắp tới vẫn chữa được.
- Retry snapshot dùng backoff có jitter (500 ms → 10 s), để api bị quá tải không bị dội thêm request.
- Market snapshot đọc từ last-value cache trong RAM: O(1), không chạm DB.
- Ở 1000 msg/s, một market snapshot chậm 100 ms có nghĩa là ~33 frame bị giữ cho mỗi symbol. Con số này nhỏ. Lesson 09 sẽ gom các frame đó thành batch.

## Interview questions

1. Vì sao phải subscribe WebSocket **trước** khi gọi REST snapshot? Vẽ timeline của lỗi nếu làm ngược.
2. Snapshot thiếu seq thì có vấn đề gì? Sửa thế nào?
3. Đọc "danh sách order" và "seq mới nhất" bằng hai query: cần isolation level nào, vì sao READ COMMITTED không đủ?
4. Vì sao publish event **sau** COMMIT, không phải trước?
5. BIGSERIAL có lỗ: client cần xử lý ra sao?
6. Khi nào dùng replay, khi nào dùng snapshot? Vì sao orders ở repo này không có replay?
7. Full-state event và delta event khác nhau thế nào? Cái nào an toàn khi áp hai lần?
8. Market state để trong RAM, order để trong DB: lý do?
9. Hai api instance cùng ghi order: kiến trúc hiện tại hỏng ở đâu?

## Things I should remember

- `state = snapshot(seq N) + events(seq > N)`. Subscribe trước, fetch sau, buffer ở giữa.
- Snapshot luôn đi kèm seq. Dữ liệu trong DB: seq và dữ liệu đọc cùng một transaction REPEATABLE READ.
- Ghi: `BEGIN → update + insert event → COMMIT → publish`.
- Snapshot **thay thế**, không merge. Response cũ không bao giờ được áp.
- Market: RAM + epoch + replay. Orders: Postgres + seq bền + snapshot.
- WS chở thay đổi. REST chở sự thật đầy đủ.

## Exercises

1. Trong `useConnection.ts`, gọi `orderSync.start()` **trước** `manager.connect()` thay vì lúc WELCOME. Order nào bị lỡ? Viết test trong `order-sync.test.ts` chứng minh.
2. Bỏ `isolationLevel: RepeatableRead` trong `OrdersService.snapshot`, rồi chạy test "consistent snapshot" 20 lần. Có lần nào fail không? Giải thích vì sao lỗi hiếm nhưng có thật.
3. Thêm `GET /api/orders/events?afterSeq=N` đọc bảng `order_events`. Đổi `OrderSync` để gap thì replay từ endpoint này trước, snapshot sau.
4. Trong `commit()`, cho publish chạy **trước** `$transaction` và ném lỗi trong `change`. Quan sát client hiện một order không có trong DB.
5. Restart api (`Ctrl+C`, `pnpm dev`). Xem `last seq` của orders chạy tiếp, còn `last seq` của market về số nhỏ. Giải thích bằng bảng "Market và orders khác nhau ở đâu".
