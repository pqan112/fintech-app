# WebSocket performance

> Lesson 03: mock engine + rate control (phần dưới). Lesson 09 sẽ viết tiếp phần batching / coalescing / throttling.

> Code: `apps/api/src/market/`, `apps/api/src/realtime/market-event-publisher.ts`, `apps/api/src/realtime/command-handler.ts`, `packages/shared/src/market.ts`, `apps/web/src/realtime/useConnection.ts`, `apps/web/src/features/market/OrderBookTable.tsx`
>
> Bản tóm tắt theo lesson: [lesson-03-mock-market-engine](../lessons/lesson-03-mock-market-engine.md).

## Thuật ngữ (đọc trước)

Thuật ngữ protocol và trading cơ bản (bid, ask, symbol…) nằm trong [02-message-protocol](02-message-protocol.md).

> **Chữ "tick" có hai nghĩa trong doc này, đừng nhầm:**
>
> - **price tick**: bước giá nhỏ nhất. BTC có tick 0.01, nên giá 90000.01 lưu thành số nguyên `9000001`.
> - **timer tick**: một lần callback của timer engine, khoảng mỗi 50 ms (`TICK_MS`).

### Trading

- **Spread**: ask − bid. Spread càng hẹp thì thị trường càng "lỏng" (dễ mua bán).
- **Mid**: điểm giữa bid và ask, `(bid + ask) / 2`.
- **bps (basis point)**: 0.01 %. Ví dụ 2 bps của 90 000 là 18.
- **Order book (sổ lệnh)**: danh sách lệnh mua và bán đang chờ khớp, gom theo mức giá.
- **Level**: một mức giá trong order book, kèm tổng số lượng ở mức đó. "Top 10" là 10 mức giá tốt nhất mỗi bên.
- **Crossed book**: bid ≥ ask. Điều này vô lý (lẽ ra đã khớp lệnh rồi), nên đó là bug.
- **Matching engine**: phần lõi của sàn, ghép lệnh mua với lệnh bán.
- **Venue**: một sàn, hay một nguồn giá (Binance, Coinbase…).
- **Market data / feed**: dòng dữ liệu liên tục gồm giá, trade và order book.
- **Snapshot vs diff**: snapshot gửi toàn bộ trạng thái hiện tại. Diff chỉ gửi phần thay đổi: nhẹ hơn, nhưng mất một diff là sai luôn.
- **Resync**: lấy lại trạng thái đúng sau khi lỡ dữ liệu (Lesson 05/06).

### Engine giả lập

- **Rate (msg/s)**: số message mỗi giây.
- **Timer resolution**: độ mịn của đồng hồ hệ điều hành. Trên Windows khoảng 1–16 ms, nên `setTimeout(fn, 1)` có thể thực tế là 15 ms.
- **Budget / accumulator**: biến cộng dồn "số event còn nợ". Phần lẻ được giữ lại cho lần sau, không bị vứt.
- **Batch (lô)**: gom nhiều event phát ra trong một lần, thay vì mỗi event một lần.
- **Elapsed**: thời gian thật đã trôi qua kể từ lần trước.
- **Stall**: tiến trình bị đứng (máy sleep, dừng debugger) rồi chạy tiếp.
- **Random walk**: mỗi bước, giá đi lên hoặc xuống một lượng ngẫu nhiên nhỏ.
- **PRNG / seed / deterministic**: PRNG là bộ sinh số "giả ngẫu nhiên" bằng công thức. Cùng seed (số khởi đầu) thì ra cùng một dãy số. Nhờ vậy kết quả lặp lại được (deterministic), tái hiện bug được.
- **Invariant**: điều luôn phải đúng, ví dụ `bid < ask`. Test canh giữ invariant.
- **Idempotent**: gọi nhiều lần cũng như gọi một lần. `start()` gọi hai lần không tạo hai timer; áp một snapshot hai lần vẫn đúng.

### Nest

- **Interface**: mô tả hình dạng của một object. Chỉ tồn tại lúc compile, runtime không còn.
- **DI (dependency injection)**: Nest tự tạo object và truyền vào constructor, thay vì class tự gọi `new`. Nhờ vậy test thay được bằng object giả.
- **Provider / token / `useFactory`**: provider là thứ Nest biết cách tạo. Token là "tên" (một hằng) để tìm provider, dùng khi không dùng class làm khoá được (ví dụ interface). `useFactory` là hàm tự viết để tạo provider.
- **Lifecycle hook**: `onModuleInit` / `onModuleDestroy`, được Nest gọi khi app bật / tắt. Chỗ để bật và dọn timer.
- **Publisher / subscriber**: bên phát event / bên đăng ký nhận event.
- **Broadcast**: gửi cho **mọi** client.
- **Hot reload**: sửa code xong, dev server tự chạy lại.
- **Overhead**: chi phí phụ, ngoài phần việc chính.
- **Index**: cấu trúc tra cứu chuẩn bị sẵn (ví dụ `symbol → Set<connection>`), để khỏi phải duyệt hết danh sách mỗi lần.

### Frontend

- **Render**: React gọi lại component để tính ra UI mới. Render nhiều = tốn CPU.
- **`useRef` vs `useState`**: đổi state thì React render lại. Đổi ref thì không, nên ref hợp để đếm nhanh.
- **External store / coalescing / throttling**: giới thiệu trước, Lesson 07/09 giải thích kỹ. External store là state nằm ngoài React. Coalescing là chỉ giữ giá trị mới nhất (90000, 90001, 90002 → 90002). Throttling là giới hạn số lần một việc chạy mỗi giây.

## What I learned

- Market data nằm sau interface `MarketDataProvider`. `MockMarketDataProvider` sinh data, `MarketEventPublisher` đẩy tới client đã subscribe. Gateway không biết giá đến từ đâu.
- **Rate là thứ phải đo được, không chỉ cài đặt.** Engine đặt 1000 msg/s nhưng lần đo đầu chỉ được 850 msg/s, vì timer của OS không nổ đúng giờ.
- Engine không dùng `setInterval(1000 / rate)`. Nó chạy timer cố định ~50 ms, và mỗi lần emit **một lô** event theo thời gian **thực sự** đã trôi qua.
- Giá được lưu dạng **số nguyên tick** (BTC 90000.01 = `9000001`). Chỉ khi gửi đi mới chuyển sang decimal string.
- Nest DI không inject được bằng interface (TS interface biến mất lúc runtime), nên phải inject bằng token `MARKET_DATA_PROVIDER`.
- Order book gửi **snapshot** top 10 mỗi lần, không gửi diff.

## Why this matters in Fintech

- **Không có nguồn tải thì không học được hiệu năng.** Sàn thật đẩy hàng trăm đến hàng nghìn event/s mỗi symbol. Debug panel của ta cần tái hiện được điều đó, có kiểm soát và không phụ thuộc API ngoài.
- **Provider trừu tượng** cho phép đổi mock sang feed thật (Binance, Coinbase) mà không sửa gateway hay client. Ở sàn thật, mỗi venue là một "adapter" sau cùng một interface.
- **Mock có seed thì deterministic.** Seed cố định (`seededRandom(42)`) cho ra cùng chuỗi giá mỗi lần, nên tái hiện được bug và test được invariant (`bid < ask`, book không bị "crossed").
- **Integer tick** là cách các matching engine thật lưu giá. Cộng trừ số nguyên luôn chính xác, còn float trôi dần sau hàng triệu bước random walk.
- **Đo rate thật.** Trong hệ thống tài chính, "cấu hình 1000/s" mà thực tế chạy 850/s là sai lệch giữa cái ta tin và cái đang xảy ra. Lesson 09 cũng dựa vào số đo, không dựa vào cấu hình.

## Core concept

### Fixed tick + budget (accumulator)

```text
mỗi ~50 ms:
  elapsed  = now() - lastTickAt          (thời gian thật, tối đa 1000 ms)
  budget  += rate × elapsed              (đơn vị: phần nghìn event)
  count    = floor(budget / 1000)
  budget  -= count × 1000                (phần lẻ được giữ cho lần sau)
  emit count event
```

| rate | event / tick (50 ms) | ghi chú                                |
| ---- | -------------------- | -------------------------------------- |
| 1    | 0.05                 | cứ ~20 tick ra 1 event, nhờ phần lẻ    |
| 10   | 0.5                  | 1 event mỗi 2 tick                     |
| 1000 | 50                   | một lô 50 event trong 1 callback timer |

Vì sao không dùng `setInterval(fn, 1000 / rate)`?

- 1000 msg/s nghĩa là timer 1 ms. Timer trên Windows có độ phân giải ~1–16 ms, nên rate thật sẽ thấp hơn nhiều.
- 1000 callback/s cũng tốn overhead hơn 20 callback/s, mỗi callback một lô.

Vì sao cộng **elapsed thật** mà không cộng `TICK_MS`? Đây là bug ta gặp ngay trong buổi học (xem _Common mistakes_).

### Rate là global

Chỉ có **một** engine, nên `SET_RATE` từ một client đổi rate cho mọi client. Server broadcast `SIMULATOR_STATUS { rate }` cho tất cả. Riêng bản gửi cho người gửi có thêm `requestId`, đó chính là reply cho command của nó. Client mới connect nhận `SIMULATOR_STATUS` ngay sau `WELCOME`.

Rate tính cho **cả 3 symbol cộng lại**, trước khi lọc subscription. Subscribe 1 symbol ở rate 1000 sẽ nhận ~333 msg/s.

### Event mix

Mỗi event: chọn ngẫu nhiên một symbol, sau đó:

- 50 % `PRICE_UPDATE`: mid đi ngẫu nhiên tối đa ±2 bps, bid/ask = mid ± 0.5 bps (tối thiểu 1 tick).
- 30 % `TRADE_CREATED`: lệnh BUY khớp ở ask, lệnh SELL khớp ở bid.
- 20 % `ORDER_BOOK_UPDATE`: snapshot 10 mức giá mỗi bên quanh bid/ask hiện tại.

### Snapshot vs diff cho order book

|                    | Snapshot (ta chọn)   | Diff (sàn thật)             |
| ------------------ | -------------------- | --------------------------- |
| Kích thước         | lớn hơn (20 mức giá) | nhỏ (chỉ mức đổi)           |
| Mất 1 frame        | frame sau tự sửa     | book sai cho tới khi resync |
| Cần `seq` + resync | không                | bắt buộc (Lesson 05)        |

Binance dùng diff kèm `lastUpdateId` và REST snapshot để resync. Đó đúng là Lesson 05 + 06. Ta chưa cần độ phức tạp đó.

## Architecture

```text
                 ┌──────────── apps/api/src/market/ ─────────────┐
  setInterval    │ MockMarketDataProvider                        │
  ~50 ms  ──────►│   budget += rate × elapsed → emit N events     │
                 │   mid/bid/ask/book: integer ticks             │
                 │   listeners.forEach(l => l(event))            │
                 └──────────────┬────────────────────────────────┘
                                │ onEvent (token MARKET_DATA_PROVIDER)
                 ┌──────────────▼──────── realtime/ ──────────────┐
                 │ MarketEventPublisher                          │
                 │   registry.subscribersOf(symbol) → send()     │
                 └──────────────┬────────────────────────────────┘
                                │ ClientConnection.send (envelope + seq)
  Browser ◄─ WS ─ PRICE_UPDATE | TRADE_CREATED | ORDER_BOOK_UPDATE | SIMULATOR_STATUS
  Browser ─ WS ─► SET_RATE{rate} → CommandHandler → provider.setRate() → broadcast status
```

| File                                  | Biết gì                 | Không biết gì             |
| ------------------------------------- | ----------------------- | ------------------------- |
| `market/mock-market-data-provider.ts` | giá, spread, book, rate | socket, subscription, seq |
| `market/market.module.ts`             | provider nào được dùng  | ai dùng                   |
| `realtime/market-event-publisher.ts`  | event → subscriber      | giá được sinh ra thế nào  |
| `realtime/command-handler.ts`         | `SET_RATE` nghĩa là gì  | timer của engine          |
| `realtime/realtime.gateway.ts`        | gửi rate lúc connect    | event mix                 |

## Implementation

1. **Contract** (`packages/shared`):
   - `MARKET_RATES = [1, 10, 100, 500, 1000]`, `MarketRateSchema = z.literal(MARKET_RATES)`;
   - event `ORDER_BOOK_UPDATE`, `SIMULATOR_STATUS`;
   - command `SET_RATE`.

   Rate 7 bị từ chối ở boundary (`INVALID_MESSAGE`), không bị "làm tròn" âm thầm.

2. **`price-math.ts`**: `formatTicks(ticks, decimals)` và `randomInt`. **`random.ts`**: PRNG mulberry32 có seed.
3. **`MockMarketDataProvider`**:
   - inject được `random` và `now` để test deterministic;
   - `start()` idempotent, `stop()` xoá timer;
   - `onModuleInit` / `onModuleDestroy` gắn vòng đời engine vào app.
4. **`MarketModule`** đăng ký `{ provide: MARKET_DATA_PROVIDER, useFactory: () => new MockMarketDataProvider() }`.
5. **`MarketEventPublisher`** đăng ký listener ở `onModuleInit`, gỡ ở `onModuleDestroy`.
6. **`CommandHandler`** xử lý `case 'SET_RATE'` rồi broadcast `SIMULATOR_STATUS`. Gateway gửi `SIMULATOR_STATUS` sau `WELCOME`.
7. Xoá `stub-market-feed.ts`.
8. **Web:**
   - `useConnection`: thêm `rate`, `setRate`, `msgPerSec` (đếm trong `ref`, mỗi giây `setState` một lần), `market[symbol].book`;
   - panel: nút chọn rate và `OrderBookTable`.

## Important code

Budget theo thời gian thật (`apps/api/src/market/mock-market-data-provider.ts`):

```ts
private tick(): void {
  const now = this.now();
  const elapsed = Math.min(now - this.lastTickAt, 1000);
  this.lastTickAt = now;
  this.budgetMilli += this.currentRate * elapsed;
  const count = Math.floor(this.budgetMilli / 1000);
  this.budgetMilli -= count * 1000;
  for (let i = 0; i < count; i++) this.emit(this.nextEvent());
}
```

Integer tick → decimal string (`apps/api/src/market/price-math.ts`):

```ts
export function formatTicks(ticks: number, decimals: number): string {
  if (!Number.isSafeInteger(ticks) || ticks < 0) throw new RangeError(/* ... */);
  if (decimals === 0) return String(ticks);
  const digits = String(ticks).padStart(decimals + 1, '0');
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`; // 5 → "0.05"
}
```

DI bằng token cho interface (`apps/api/src/realtime/market-event-publisher.ts`):

```ts
constructor(
  @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
  private readonly registry: ConnectionRegistry,
) {}

publish(event: MarketEvent): void {
  for (const connection of this.registry.subscribersOf(event.payload.symbol)) {
    connection.send(event.type, event.payload);
  }
}
```

Rate global, reply có `requestId` (`apps/api/src/realtime/command-handler.ts`):

```ts
case 'SET_RATE':
  this.provider.setRate(command.payload.rate);
  for (const other of this.registry.all()) {
    other.send('SIMULATOR_STATUS', {
      rate: this.provider.rate,
      ...(other === connection ? { requestId: command.requestId } : {}),
    });
  }
  return;
```

Test timer trễ (`apps/api/src/market/mock-market-data-provider.spec.ts`). Clock giả đi 62.5 ms mỗi callback, mô phỏng Windows:

```ts
for (let i = 0; i < 16; i++) {
  clock += 62.5; // 16 × 62.5 ms = 1 s thật, chỉ 16 callback
  vi.advanceTimersByTime(TICK_MS);
}
expect(count).toBe(1000); // cộng cố định 50 ms mỗi tick sẽ ra 800
```

## Common mistakes

- **Giả định timer nổ đúng giờ.** Bản đầu cộng `rate × TICK_MS` mỗi tick. Chạy thật trên Windows ở rate 1000 chỉ đo được **850 msg/s**: interval 50 ms thực tế nổ mỗi ~59 ms. Sửa bằng cách đo `performance.now()`, kết quả 1007 msg/s.
- **Không giới hạn `elapsed`.** Máy sleep 1 phút, khi thức dậy engine "trả nợ" 60 000 event trong một lô. Ta giới hạn ở 1 s.
- **`setInterval(fn, 1000 / rate)`** ở rate cao: độ phân giải timer làm rate thật thấp hơn cấu hình nhiều.
- **Float cho giá trong engine.** `price *= 1 + noise` sau hàng triệu bước sẽ cho ra `90000.00000000001`. Ta dùng integer tick.
- **Random walk không có sàn.** Giá có thể về 0 hoặc âm. Ta chặn ở 10 % giá khởi điểm.
- **Inject bằng interface** (`constructor(private p: MarketDataProvider)`). Nest thấy `Object` lúc runtime và báo lỗi không resolve được. Phải dùng token.
- **Quên `stop()` / gỡ listener.** Timer sống lâu hơn app, test bị treo, hot reload sinh ra hai engine. `start()` idempotent và `onModuleDestroy` dọn cả hai.
- **Để engine biết về socket.** Lúc đó không test được engine nếu không có mạng, và không đổi được sang feed thật.

## Performance considerations

- Rate 1000 = 20 callback timer/s, mỗi callback một lô 50 event. Phía server, chi phí lớn nhất là `JSON.stringify` + `socket.send` cho từng subscriber.
- `subscribersOf(symbol)` tạo một mảng mới cho mỗi event (O(số connection)). Với vài client thì không đáng kể. Khi có nhiều client, nên giữ một index `symbol → Set<connection>`.
- **Phía web, ta vẫn `setState` cho từng message, có chủ ý.** Ở 1000 msg/s:
  - mỗi frame gọi `setReceived` + `setMarket`;
  - React phải render lại cả panel mỗi lần;
  - log và bảng giá nhảy, giật, CPU tab tăng.

  Lesson 07 (external store) và Lesson 09 (coalescing) sẽ sửa, và ta sẽ có số đo để so trước / sau.

- `msgPerSec` đếm trong `useRef` và chỉ `setState` mỗi giây một lần. Đây là ví dụ nhỏ đầu tiên của việc **tách tần số đo khỏi tần số render**.
- Snapshot order book (~20 level, ~1 KB) tốn băng thông hơn diff. Đổi lại, client không cần logic resync.

## Interview questions

1. Làm sao phát event đều đặn 1000 lần/s trong Node khi timer không chính xác tới 1 ms?
2. Vì sao lưu giá dạng integer tick trong engine? Khi nào mới chuyển sang decimal string?
3. Vì sao tách `MarketDataProvider` khỏi gateway? Nếu thêm feed Binance thật thì đổi những file nào?
4. Order book nên gửi snapshot hay diff? Mỗi cách đòi hỏi gì ở client?
5. Một control (rate) có tác dụng global. Bạn báo cho các client khác thế nào, và reply cho người gửi thế nào?
6. Vì sao mock cần seed? Seed giúp gì khi debug sự cố?

## Things I should remember

- Đặt rate chưa đủ, phải **đo** rate: 1000 cấu hình đã từng thành 850 thật.
- Timer cố định + budget theo thời gian thật + giới hạn stall.
- Giá trong engine là integer tick. Protocol dùng decimal string.
- Provider không biết socket. Publisher không biết giá sinh ra thế nào.
- Interface trong Nest DI cần token.
- Rate tính cho cả 3 symbol cộng lại, trước khi lọc subscription.

## Exercises

1. `pnpm dev`, tick cả 3 symbol, chọn **1 msg/s** rồi **1000 msg/s**. Xem `msg/s` trong panel và CPU tab trong Task Manager của Chrome. UI có theo kịp không?
2. Mở 2 tab. Đổi rate ở tab A, tab B cập nhật `current` ngay. So sánh log 2 tab: tab nào thấy `(req-N)`?
3. Ở rate 1000, chỉ tick BTCUSDT. `msg/s` khoảng bao nhiêu? Vì sao?
4. Trong `tick()`, thay `elapsed` bằng `TICK_MS` rồi chạy test. Test nào fail và in ra số mấy? Xong thì revert.
5. Đổi `HALF_SPREAD_BPS` thành 5 và quan sát bảng order book. Test nào bảo vệ invariant `bid < ask`?
6. (Suy nghĩ) Nếu thêm `RealMarketDataProvider` đọc từ Binance, `setRate` nên làm gì?
