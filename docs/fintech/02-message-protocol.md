# Lesson 02 — Typed WebSocket message protocol + market events

> Code: `packages/shared/src/protocol/`, `apps/api/src/realtime/`, `apps/web/src/realtime/`, `apps/web/src/features/connection/ConnectionPanel.tsx`

## Thuật ngữ (đọc trước)

Thuật ngữ mạng và WebSocket (RTT, frame, socket…) được giải thích trong [01-websocket-basics](01-websocket-basics.md).

### Protocol

- **Protocol**: bộ luật hai bên thống nhất về format của message.
- **Contract**: protocol được viết thành code dùng chung (`packages/shared`), để web và api không thể hiểu lệch nhau.
- **Envelope (phong bì)**: các field chung bọc ngoài mọi message: `type`, `seq`, `timestamp`, `payload`. Giống phong bì thư: bên ngoài ghi loại thư và số thứ tự, bên trong là nội dung.
- **Payload**: phần nội dung riêng của từng loại message.
- **Event vs command**: event là server báo "việc này đã xảy ra" (`PRICE_UPDATE`). Command là client yêu cầu "hãy làm việc này" (`SUBSCRIBE`).
- **seq (sequence number)**: số thứ tự 1, 2, 3… mà server đánh cho mỗi frame. Thiếu một số là biết đã mất message.
- **requestId**: mã client tự đặt cho mỗi command. Server chép nó vào reply, để client biết reply nào trả lời command nào. Việc ghép này gọi là **correlation**.
- **Timestamp ISO-8601 UTC**: thời gian dạng chuỗi chuẩn, ví dụ `2026-12-01T10:00:00.000Z`. Chữ `Z` nghĩa là giờ UTC (Việt Nam = UTC+7).
- **Subscribe / unsubscribe**: đăng ký / huỷ nhận dữ liệu của một symbol.

### Type và validate

- **Runtime vs compile time**: compile time là lúc `tsc` kiểm tra code. Runtime là lúc code chạy thật. Type của TypeScript biến mất lúc runtime, nên dữ liệu từ mạng vẫn phải kiểm tra.
- **Shape**: cấu trúc của một object: có những field nào, mỗi field kiểu gì.
- **Discriminated union**: kiểu "một trong nhiều dạng". Mọi dạng có chung một field (gọi là **discriminant**, ở đây là `type`) mang giá trị khác nhau. Kiểm tra `type` xong là TypeScript biết đang ở dạng nào.
- **Boundary / edge (biên)**: chỗ dữ liệu từ bên ngoài (mạng) đi vào code của ta. Validate một lần ở đó, bên trong dùng yên tâm.
- **Parse / validate**: parse là biến text thô thành dữ liệu có cấu trúc (`JSON.parse`). Validate là kiểm tra dữ liệu đó có đúng luật không.
- **`unknown`**: kiểu TypeScript "chưa biết là gì", bắt buộc kiểm tra trước khi dùng. `any` thì cho dùng bừa.
- **Schema**: bản mô tả dữ liệu hợp lệ trông thế nào, dùng để validate lúc runtime.
- **zod / `z.infer`**: zod là thư viện viết schema. `z.infer` lấy type TypeScript ra từ schema, nên không phải viết type hai lần.
- **Type guard**: hàm tự viết dạng `isX(value): value is X` để kiểm tra kiểu.
- **Exhaustive switch / `assertNever`**: `switch` xử lý đủ mọi giá trị của `type`. Thêm type mới mà quên `case` thì compile lỗi.
- **Strict / lenient**: schema strict từ chối message có field lạ. Schema lenient bỏ field lạ đi và vẫn chấp nhận message.
- **Forward compatibility**: server bản mới thêm field, client bản cũ vẫn chạy bình thường.
- **Dependency runtime**: thư viện được đóng gói vào app và chạy trên máy user. Khác với devDependency, chỉ dùng lúc build/test.
- **Tree-shake**: bundler tự bỏ phần thư viện không được dùng, cho file nhẹ hơn.

### Số và tiền

- **Float (IEEE-754)**: cách máy tính lưu số thập phân ở dạng nhị phân. Nó không chính xác tuyệt đối: `0.1 + 0.2 = 0.30000000000000004`.
- **Decimal string**: gửi số dưới dạng chuỗi (`"90001.23"`) để không mất độ chính xác.
- **2^53**: số nguyên lớn nhất mà `number` của JS lưu chính xác (~9 triệu tỉ).

### Server

- **maxPayload**: giới hạn kích thước một frame (ở đây 1 MB). Frame lớn hơn thì kết nối bị đóng.
- **Backpressure**: bên nhận đọc chậm hơn bên gửi, nên bên gửi phải chậm lại thay vì dồn đống trong bộ nhớ.
- **Graceful close**: đóng kết nối đàng hoàng (gửi close frame, chờ bên kia xác nhận) thay vì cắt ngang.
- **Event loop**: Node chạy JS trên **một** luồng. Một việc nặng (ví dụ parse 100 MB) chặn mọi việc khác tới khi xong.
- **Audit**: lưu vết để sau này tra lại ai làm gì, và vì sao một request bị từ chối.
- **Protobuf / SBE**: format binary thay cho text JSON. Nhỏ và nhanh hơn, nhưng mắt người không đọc được.
- **Low-latency**: độ trễ thấp.

### Trading cơ bản

- **Symbol**: cặp giao dịch. `BTCUSDT` là giá BTC tính bằng USDT (một stablecoin ≈ 1 USD).
- **Bid / ask**: bid là giá cao nhất người mua đang sẵn sàng trả. Ask là giá thấp nhất người bán chấp nhận. Mua ngay thì khớp ở ask, bán ngay thì khớp ở bid.
- **Trade**: một lần khớp lệnh, gồm giá, số lượng và bên chủ động (BUY/SELL).

## What I learned

- Mọi frame server gửi xuống có **cùng một envelope**: `{ type, seq, timestamp, payload }`. `type` là trường phân biệt (discriminant) của một **discriminated union**.
- Sau `switch (event.type)`, TypeScript tự biết `payload` có shape nào. Không còn `message.data as { clientId: string }` như Lesson 01.
- **Dữ liệu từ mạng luôn là `unknown`.** Chỉ hàm parse ở boundary (`parseServerEvent` / `parseClientCommand`) được biến nó thành type đã kiểm tra.
- Với **zod**, schema là nguồn sự thật duy nhất. Type được suy ra từ schema bằng `z.infer`, nên type và validator không thể lệch nhau.
- Frame sai **không bị bỏ qua im lặng**. Server trả `ERROR` có `code` và `requestId`. Client đếm frame bị từ chối và không bao giờ đưa frame đó vào state.
- Client → server là **command** `{ type, requestId, payload }`. `requestId` giúp ghép reply với đúng command trên cùng một socket.

## Why this matters in Fintech

- **Giá là decimal string, không phải number.** `0.1 + 0.2 === 0.30000000000000004`. Schema `DecimalStringSchema` từ chối `price: 90001.23` (number), nên float không thể lọt vào protocol.
- **Một giá sai còn tệ hơn không có giá.** Nếu frame hỏng được áp nửa vời vào state, trader sẽ đặt lệnh dựa trên số sai. Vì vậy ta validate toàn bộ frame trước, sau đó áp tất cả hoặc không áp gì.
- **`seq` có ngay từ bây giờ.** Lesson 05 dùng nó để phát hiện mất message (gap). Nếu không có `seq`, client không biết mình đã bỏ lỡ một lần khớp lệnh hay một lần đổi giá.
- **Contract chung trong `packages/shared`.** Web và api import cùng một schema. Đổi format ở một bên mà quên bên kia thì build fail, không phải user phát hiện trên production.
- **Mã lỗi rõ ràng** (`INVALID_JSON`, `UNSUPPORTED_TYPE`, `INVALID_MESSAGE`) giúp debug và audit. Hệ thống tài chính cần biết vì sao một request bị từ chối.

## Core concept

### Envelope

```json
{
  "type": "PRICE_UPDATE",
  "seq": 7,
  "timestamp": "2026-12-01T00:25:47.120Z",
  "payload": { "symbol": "BTCUSDT", "price": "90025.15", "bid": "90024.25", "ask": "90026.05" }
}
```

| Field       | Ý nghĩa                                                                          |
| ----------- | -------------------------------------------------------------------------------- |
| `type`      | discriminant, quyết định shape của `payload`                                     |
| `seq`       | số thứ tự frame trên connection này: 1, 2, 3… (Lesson 05: gap detection)         |
| `timestamp` | lúc server tạo event (ISO-8601 UTC). Dùng để đo độ trễ, không dùng để sắp thứ tự |
| `payload`   | dữ liệu riêng của từng type                                                      |

Vì sao sắp thứ tự bằng `seq` mà không bằng `timestamp`? Hai event có thể cùng millisecond, và đồng hồ giữa các server có thể lệch nhau. `seq` là số nguyên tăng đúng 1 mỗi frame, nên thiếu một số là biết ngay.

### Server events vs client commands

| Hướng           | Type                                                                                                                                                            | Envelope                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| server → client | `WELCOME`, `SERVER_TIME`, `SUBSCRIBED`, `UNSUBSCRIBED`, `ECHO`, `PRICE_UPDATE`, `TRADE_CREATED`, `ERROR` (+ Lesson 03: `ORDER_BOOK_UPDATE`, `SIMULATOR_STATUS`) | `{ type, seq, timestamp, payload }` |
| client → server | `SUBSCRIBE`, `UNSUBSCRIBE`, `ECHO` (+ Lesson 03: `SET_RATE`)                                                                                                    | `{ type, requestId, payload }`      |

**Bổ sung ở Lesson 03** (chi tiết trong [07-websocket-performance](07-websocket-performance.md)):

- `ORDER_BOOK_UPDATE { symbol, bids, asks }`: snapshot top 10. Mỗi level là `{ price, quantity }`, cả hai đều là decimal string.
- `SET_RATE { rate }`: `rate` phải nằm trong `MARKET_RATES` (`z.literal([1, 10, 100, 500, 1000])`).
- `SIMULATOR_STATUS { rate, requestId? }`: broadcast cho mọi client. Chỉ người gửi `SET_RATE` nhận bản có `requestId`.
- `StubMarketFeed` đã bị xoá. `MockMarketDataProvider` thay thế nó.

Command không có `seq`, vì `seq` dùng để sắp thứ tự **stream event của server**. Command cần thứ khác: `requestId`, để reply (`SUBSCRIBED`, `ECHO`, `ERROR`) ghép được với đúng command.

### Boundary validation

```text
bytes ─► string ─► JSON.parse ─► unknown ─► zod.safeParse ─► ServerEvent (typed)
                     │ throw                    │ fail
                     ▼                          ▼
               INVALID_JSON          UNSUPPORTED_TYPE / INVALID_MESSAGE
```

Hàm parse **không bao giờ throw**. Nó trả `ParseResult<T> = { ok: true, value } | { ok: false, error }`. Frame xấu là **input bình thường** (client lỗi, kẻ tấn công, bản deploy cũ), không phải bug, nên người gọi bắt buộc phải xử lý cả hai nhánh.

### Q: Vì sao dùng zod? (câu hỏi của bạn trong buổi học)

Bạn chọn zod cho "app hiện đại". Lý do kỹ thuật:

- **Một nguồn sự thật.** Viết schema một lần, `z.infer` sinh ra type. Nếu viết type guard tay, ta phải giữ `interface` và hàm `isX()` khớp nhau bằng tay, và chúng sẽ lệch dần.
- **Thông báo lỗi có cấu trúc.** `z.prettifyError` cho biết field nào sai, ví dụ `✖ Invalid input → at payload.symbols[0]`.
- **`z.discriminatedUnion`** chọn nhánh theo `type` trước rồi mới validate nhánh đó. Nhanh hơn và lỗi rõ hơn `z.union` (thử từng nhánh).
- Cái giá: thêm một dependency runtime (~60 KB min, tree-shake được một phần) và tốn CPU cho mỗi frame. Ở 1000 msg/s thì vẫn rẻ so với chi phí render. Lesson 09 sẽ đo.
- Lựa chọn khác:
  - **valibot**: nhỏ hơn nhiều, API dạng function.
  - **typia / ajv + JSON Schema**: nhanh nhất, nhưng cần build step hoặc codegen.
  - **Protobuf / SBE**: sàn lớn dùng cho feed low-latency. Payload binary nên nhỏ và nhanh, nhưng khó debug trong DevTools.

### Q: App fintech lớn route message thế nào? (câu hỏi của bạn trong buổi học)

Các sàn lớn đều dùng **protocol của riêng họ**. Binance có `{ method, params, id }`, Coinbase có `{ type, channels }`, Kraken có `{ method, params, req_id }`. Gateway của họ làm 4 việc theo thứ tự:

1. Giới hạn kích thước frame và tốc độ gửi (**transport**).
2. Parse và validate schema ở edge.
3. Route **tường minh** theo `type` / `method` tới handler.
4. Frame sai luôn nhận lỗi có code và id của request.

Nest `@SubscribeMessage('x')` tiện cho demo, nhưng có 2 nhược điểm:

- Validation bị ẩn trong framework.
- Frame có `event` không khớp handler nào bị **bỏ qua mà không báo gì**. Client không biết command của mình đã đi đâu.

Repo này chia trách nhiệm như sau:

- **Nest `WsAdapter` giữ phần transport.** Nó đã làm tốt các việc: `maxPayload` 1 MB, backpressure (ngừng đọc client không đọc reply), graceful close.
- **Ta giữ phần protocol.** Mọi frame đi vào **một** handler dạng raw text, qua zod, rồi tới `switch` exhaustive trong `CommandHandler`.

## Architecture

```text
packages/shared/src/protocol/
  primitives.ts       DecimalString, MarketSymbol, IsoTimestamp, RequestId
  server-events.ts    ServerEventSchema (discriminatedUnion) → type ServerEvent
  client-commands.ts  ClientCommandSchema (discriminatedUnion) → type ClientCommand
  parse.ts            parseServerEvent / parseClientCommand → ParseResult<T>
  assert-never.ts     exhaustive switch check
            ▲ import                                   ▲ import
            │                                          │
apps/web                                    apps/api/src/realtime
 ws-client.ts   raw → parseServerEvent        ws-adapter.ts    every frame → RAW_FRAME (raw text)
   ok  → onEvent(ServerEvent)                 realtime.gateway.ts  boundary: parse → ERROR | CommandHandler
   err → onInvalidFrame(error)                command-handler.ts   SUBSCRIBE / UNSUBSCRIBE / ECHO (business)
 useConnection.ts  switch(event.type)         client-connection.ts send(): envelope + seq++ + timestamp
 ConnectionPanel   market table, bad frames   connection-registry.ts  socket → ClientConnection
                                              stub-market-feed.ts  TEMP: PRICE_UPDATE/TRADE_CREATED 1/s
```

Mỗi tầng một việc:

| File                   | Biết gì                    | Không biết gì                   |
| ---------------------- | -------------------------- | ------------------------------- |
| `ws-adapter.ts`        | frame thô                  | protocol                        |
| `realtime.gateway.ts`  | lifecycle, validate        | SUBSCRIBE nghĩa là gì           |
| `command-handler.ts`   | nghiệp vụ của từng command | socket, JSON                    |
| `client-connection.ts` | envelope, `seq`            | ai gọi send, vì sao             |
| `ws-client.ts` (web)   | socket, validate           | React, PRICE_UPDATE nghĩa là gì |

## Implementation

1. **Schema** (`packages/shared/src/protocol/server-events.ts`). Helper `serverEvent(type, payload)` tạo object có `type: z.literal(type)`, `seq`, `timestamp`, `payload`. Tất cả gom vào `z.discriminatedUnion('type', [...])`.
2. **Parse** (`parse.ts`). `JSON.parse` trong `try`, rồi `safeParse`. Khi fail thì phân loại lỗi:
   - `type` là string nhưng không có trong danh sách → `UNSUPPORTED_TYPE`;
   - còn lại → `INVALID_MESSAGE` kèm `z.prettifyError`.

   Cả hai trường hợp đều cố đọc lại `requestId` để trả về cho người gửi.

3. **Adapter** (`apps/api/src/realtime/ws-adapter.ts`). `messageParser` của `WsAdapter` bọc mọi frame thành `{ event: RAW_FRAME, data: rawText }`. `main.ts` và test dùng chung `createWsAdapter()`.
4. **Gateway.** `@SubscribeMessage(RAW_FRAME) handleFrame()` gọi `parseClientCommand`. Fail thì `connection.send('ERROR', error)`, ok thì `commands.handle(...)`.
5. **`ClientConnection.send(type, payload)`** là nơi **duy nhất** tạo envelope. Generic `ServerEventPayload<T>` buộc payload phải đúng với type.
6. **Stub feed** (tạm thời). Mỗi giây, symbol nào có subscriber thì random walk ±0.05 % rồi gửi `PRICE_UPDATE` + `TRADE_CREATED`. Lesson 03 thay bằng `MockMarketDataProvider`.
7. **Web.** `WsClient.onEvent` chỉ nhận frame hợp lệ. `onInvalidFrame` nhận frame vi phạm contract. `send(command: ClientCommand)` có type-check. `sendRaw` chỉ dùng cho nút debug.

## Important code

Type suy ra từ schema (`packages/shared/src/protocol/server-events.ts`):

```ts
export const ServerEventSchema = z.discriminatedUnion('type', [
  serverEvent('WELCOME', z.object({ clientId: z.string(), serverTime: IsoTimestampSchema })),
  // ...
  serverEvent(
    'PRICE_UPDATE',
    z.object({
      symbol: MarketSymbolSchema,
      price: DecimalStringSchema,
      bid: DecimalStringSchema,
      ask: DecimalStringSchema,
    }),
  ),
  serverEvent('ERROR', ProtocolErrorSchema),
]);

export type ServerEvent = z.infer<typeof ServerEventSchema>;
export type ServerEventPayload<T extends ServerEventType> = Extract<
  ServerEvent,
  { type: T }
>['payload'];
```

Boundary ở server (`apps/api/src/realtime/realtime.gateway.ts`):

```ts
@SubscribeMessage(RAW_FRAME)
handleFrame(@ConnectedSocket() socket: WebSocket, @MessageBody() raw: string): void {
  const connection = this.registry.get(socket);
  if (!connection) return;

  const result = parseClientCommand(raw);
  if (!result.ok) {
    connection.send('ERROR', result.error);
    return;
  }
  this.commands.handle(connection, result.value);
}
```

Envelope và `seq` ở **một chỗ** (`apps/api/src/realtime/client-connection.ts`):

```ts
send<T extends ServerEventType>(type: T, payload: ServerEventPayload<T>): void {
  if (this.socket.readyState !== WebSocket.OPEN) return; // không "đốt" seq cho frame không gửi
  this.seq += 1;
  this.socket.send(JSON.stringify({ type, seq: this.seq, timestamp: new Date().toISOString(), payload }));
}
```

Exhaustive switch (`apps/api/src/realtime/command-handler.ts`, `apps/web/src/realtime/useConnection.ts`):

```ts
switch (command.type) {
  case 'SUBSCRIBE':
    /* command.payload.symbols: MarketSymbol[] */ return;
  case 'UNSUBSCRIBE':
    return;
  case 'ECHO':
    return;
  default:
    assertNever(command); // thêm command mới mà quên case → compile error
}
```

Test server không bao giờ phát frame sai (`apps/api/src/realtime/realtime.gateway.spec.ts`). Mọi frame nhận được trong test đều chạy qua parser dùng chung:

```ts
const result = parseServerEvent(String(ev.data));
if (!result.ok) throw new Error(`server sent an invalid frame: ${result.error.message}`);
```

## Common mistakes

- **Ép kiểu thay vì validate**, ví dụ `JSON.parse(raw) as ServerEvent`. Compiler yên lặng, nhưng runtime nhận gì cũng tin.
- **Giá là `number`.** Sai số float, và `JSON.parse` của số lớn mất độ chính xác (> 2^53).
- **`throw` trong parser.** Một frame xấu có thể làm sập vòng xử lý message, hoặc crash process phía server.
- **Bỏ qua frame xấu mà không báo.** Client không biết command bị từ chối và cứ chờ mãi một reply không bao giờ tới.
- **Thêm type mới vào union mà không thêm `case`.** `assertNever` biến lỗi này thành compile error.
- **Tạo envelope rải rác ở nhiều chỗ.** Sớm muộn sẽ có chỗ quên `seq` hoặc `timestamp`. Ở repo này chỉ `ClientConnection.send` tạo envelope.
- **Dùng `z.strictObject` cho event server → client.** Server thêm field mới là client cũ từ chối toàn bộ frame. Repo này dùng `z.object` (bỏ field lạ) để giữ tương thích về sau.
- **Log mọi frame xấu ở mức `warn`/`error` trên server.** Một client độc hại có thể làm ngập log. Gateway chỉ log ở mức `debug`.

## Performance considerations

- Mỗi frame tốn `JSON.parse` + `zod.safeParse`. Với frame nhỏ (~150 byte), cả hai chỉ mất vài micro giây, không đáng kể ở 1000 msg/s. Lesson 09 sẽ đo thật trong debug panel.
- `z.discriminatedUnion` chọn nhánh theo `type` (O(1)), không thử lần lượt từng nhánh.
- Server **không** validate frame gửi đi lúc runtime (tốn CPU cho mọi frame của mọi client). Thay vào đó:
  - generic `ServerEventPayload<T>` kiểm tra lúc compile;
  - integration test parse mọi frame server gửi.
- `WsAdapter` giới hạn `maxPayload` 1 MB **trước** `JSON.parse`. Nếu không giới hạn, một frame 100 MB có thể khóa event loop.
- Hook `useConnection` vẫn `setState` cho mỗi event (stub chỉ ~7 msg/s). Ở 1000 msg/s cách này sẽ sập. Lesson 07 và 09 sẽ sửa.

## Interview questions

1. Discriminated union là gì? Vì sao nó tốt hơn `{ type: string; data: any }`?
2. Vì sao phải validate ở boundary khi TypeScript đã có type?
3. Vì sao giá và số lượng gửi dạng string? Nếu gửi `number` thì gì sai?
4. `seq` và `requestId` khác nhau thế nào? Vì sao command không có `seq`?
5. Schema event server → client nên strict hay lenient với field lạ? Vì sao?
6. Server nên phản hồi ra sao khi nhận frame không hợp lệ? Nên đóng kết nối hay không?
7. `assertNever` hoạt động thế nào ở compile time?

## Things I should remember

- Network data = `unknown` cho tới khi parser nói khác.
- Schema là nguồn sự thật. Type = `z.infer<typeof Schema>`.
- Parser trả `ParseResult` và không bao giờ throw.
- Một nơi tạo envelope (`ClientConnection.send`), một nơi validate (gateway / `WsClient`), một nơi chứa nghiệp vụ (`CommandHandler`).
- Tiền là decimal string.
- Frame xấu → `ERROR` có `code` + `requestId`, kết nối vẫn sống.

## Exercises

1. Chạy `pnpm dev`, mở http://localhost:5173. Tick BTCUSDT: log hiện `SUBSCRIBED`, bảng giá nhảy mỗi giây. Bỏ tick: hết nhận.
2. Bấm 3 nút debug (**Invalid JSON**, **Unknown type**, **Invalid payload**). Đọc 3 `ERROR` trong log và chú ý `requestId` (`dbg-1`, `dbg-2`).
3. Mở DevTools → Network → WS → Messages. Quan sát `seq` tăng 1, 2, 3… liên tục, kể cả frame `ERROR`.
4. Thêm command `PING` vào `ClientCommandSchema` nhưng chưa thêm `case` trong `CommandHandler`. Chạy `pnpm typecheck` và đọc lỗi `assertNever`. Xong thì revert.
5. Sửa `StubMarketFeed` gửi `price: price` (number) thay vì `toFixed(2)`. Test nào fail? Vì sao TypeScript bắt được lỗi này trước cả khi chạy test?
