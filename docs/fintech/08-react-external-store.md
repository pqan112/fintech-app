# React + external store

> Lesson 07 viết phần nền (external store, Zustand, `useSyncExternalStore`). Lesson 10 sẽ mở rộng: đo render, memo, virtualization.

## Thuật ngữ (đọc trước)

- **State**: dữ liệu mà UI hiển thị, ví dụ giá BTC, danh sách order, trạng thái socket.
- **Render (React)**: React gọi lại hàm component để tính ra UI mới. Render nhiều không có nghĩa là DOM đổi nhiều, nhưng mỗi lần render đều tốn CPU.
- **Commit**: bước React thật sự ghi thay đổi vào DOM sau khi render. `useEffect` chạy sau commit.
- **Re-render**: component render lại vì state, props hoặc store nó đọc đã đổi. Mặc định, khi cha render lại thì mọi con cũng render lại.
- **`useState`**: state nằm _trong_ React, gắn với một component. Gọi `setX` thì component đó và cả cây con render lại.
- **External store (store ngoài)**: object TypeScript thường, nằm ngoài React, có `getState` và `subscribe`. Giống bảng tỷ số ở sân vận động: bảng đổi số, ai đang nhìn thì thấy, bảng không cần biết khán giả là ai.
- **Subscribe / listener**: đăng ký "báo tôi khi có thay đổi". Listener là hàm được gọi lúc đó. `subscribe` trả về hàm huỷ đăng ký (unsubscribe).
- **Snapshot**: giá trị của store ở một thời điểm. Ví dụ `{ received: 1200, msgPerSec: 998 }`.
- **Immutable (bất biến)**: không sửa object cũ, mà tạo object mới. Như hoá đơn đã in: muốn sửa thì in hoá đơn mới, không tẩy xoá hoá đơn cũ.
- **Tham chiếu (reference)** và **`Object.is`**: hai biến cùng trỏ một object thì `Object.is(a, b) === true`. React dùng phép so này để biết "có đổi không". Nó không so từng field.
- **`useSyncExternalStore` (uSES)**: hook của React 18+ để đọc external store một cách an toàn. Nhận `subscribe` và `getSnapshot`.
- **Selector**: hàm chọn một lát của state, ví dụ `(s) => s.rows.BTCUSDT?.quote`. Component chỉ render lại khi kết quả selector đổi (theo `Object.is`).
- **Selective subscription**: mỗi component chỉ subscribe lát nó cần. Giá BTC đổi thì chỉ dòng BTC render lại.
- **Tearing (xé hình)**: trong cùng một lần render, hai component đọc store ở hai thời điểm khác nhau nên hiện hai giá khác nhau cho cùng một mã. Giống ảnh chụp màn hình bị lệch nửa trên với nửa dưới. uSES chặn được việc này.
- **Concurrent rendering**: React 18 có thể tạm dừng một lần render rồi chạy tiếp. Đó là lý do có tearing nếu đọc store bằng cách khác.
- **Zustand**: thư viện store nhỏ (~1 KB). `create()` trả về một hook, đồng thời cũng là một store (`getState` / `setState` / `subscribe`).
- **Action**: hàm thay đổi state, ví dụ `marketActions.applyPrice(quote)`.
- **Context (React)**: cơ chế truyền giá trị xuống cây component. Value đổi thì **mọi** consumer render lại, không có selector.
- **StrictMode**: chế độ dev của React. Nó mount → unmount → mount để bắt effect quên dọn dẹp.
- **Frequency (tần suất)** network / state / render: xem [07-websocket-performance](07-websocket-performance.md).

## What I learned

- `useState` cho mỗi message gắn tần suất render với tần suất network. 1000 msg/s thì 1000 lần render toàn panel mỗi giây.
- External store tách _nơi giữ data_ khỏi _nơi hiển thị_. Transport ghi store. React chỉ đọc lát nó cần.
- `useSyncExternalStore` là cầu nối chính thức. Zustand là uSES cộng selector cộng API gọn.
- Selective subscription chỉ chạy khi update là **immutable từng phần**: dòng không đổi phải giữ tham chiếu cũ.
- Lesson này sửa **ai** render. Lesson 09 sửa **bao nhiêu lần** (batching, coalescing).

## Why this matters in Fintech

Màn hình trading có hàng chục widget: giá, order book, trades, orders, portfolio, chart, header. Data đổi hàng trăm lần mỗi giây, nhưng mỗi widget chỉ quan tâm một phần. Nếu tick BTC làm render lại bảng orders, form đặt lệnh, lịch sử giao dịch:

- CPU bị chiếm, input gõ bị trễ. Trader bấm "Buy" trễ 200 ms là mất giá.
- Main thread bận thì đọc frame WebSocket cũng chậm theo, và độ trễ dồn lại.
- Pin và nhiệt trên laptop, điện thoại.

Bên cạnh đó, giá hiển thị phải **nhất quán**: header ghi BTC 90001, còn order book cùng lúc ghi 90000 (tearing) thì trader mất niềm tin. uSES đảm bảo trong một lần render mọi component thấy cùng một snapshot.

## Core concept

### Trước (Lesson 01–06)

```text
frame → useConnection: setMarket(...) → ConnectionPanel render → MỌI con render (log, orders, nút…)
```

### Sau (Lesson 07)

```text
frame → runtime.ts → marketActions.applyPrice → store.setState (immutable, chỉ dòng BTC mới)
      → Zustand gọi listener của từng component → chạy selector → Object.is(old, new)?
          MarketRow:BTCUSDT  quote mới        → render
          MarketRow:ETHUSDT  cùng tham chiếu  → bỏ qua
          OrdersTable        orders không đổi → bỏ qua
```

### Hợp đồng của `useSyncExternalStore`

```ts
const value = useSyncExternalStore(subscribe, getSnapshot);
```

1. `subscribe(listener)` trả về unsubscribe. Gọi `listener()` khi state **có thể** đã đổi.
2. `getSnapshot()` phải trả **cùng tham chiếu** nếu state chưa đổi. Trả object mới mỗi lần thì React tưởng luôn đổi, sinh lỗi "The result of getSnapshot should be cached" hoặc render vô hạn.
3. Vì vậy state phải immutable: thay object, không sửa field bên trong.

### Hai cách publish trong repo

| Store                                  | Ghi khi nào                    | Publish cho React khi nào        |
| -------------------------------------- | ------------------------------ | -------------------------------- |
| market / orders / connection (Zustand) | mỗi event                      | ngay (mỗi `setState`)            |
| metrics (tự viết)                      | mỗi frame, vào **biến thường** | mỗi 250 ms, **một** snapshot mới |

Metrics đếm 1000 lần/s nhưng chỉ báo React 4 lần/s. Đây là dạng throttling đơn giản nhất, cũng là bản xem trước của Lesson 09.

## Architecture

```text
WsClient → ConnectionManager → FaultInjector ─┬─ StreamSync (market) ─┐
                                              └─ OrderSync (orders) ──┤
                                                                      ▼
                         apps/web/src/realtime/runtime.ts (TS thuần, ngoài React)
                                    │ switch(event.type) → actions
          ┌──────────────────┬──────┴───────────┬─────────────────────────┐
          ▼                  ▼                  ▼                         ▼
   useMarketStore     useOrdersStore    useConnectionStore      metrics (external-store.ts)
     (Zustand)          (Zustand)          (Zustand)            counters → publish 250 ms
          │ selector         │ selector         │ selector                │ useExternalStore
          ▼                  ▼                  ▼                         ▼
  MarketRow×N, OrderBook  OrdersTable   Status, Controls, Log   SessionInfo, Recovery, Renders

  App: useEffect(() => startRealtime(), [])   ← React chỉ bật/tắt pipeline
```

## Implementation

| File                                     | Vai trò                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `apps/web/src/store/external-store.ts`   | store tự viết + `useExternalStore(store, selector)`                            |
| `apps/web/src/store/metrics-store.ts`    | bộ đếm frame / invalid / render, `publish`, `rollSecond`, `useRenderCount`     |
| `apps/web/src/store/market-store.ts`     | Zustand: `rows[symbol] = { quote, lastTrade, book }`, `patchRow`               |
| `apps/web/src/store/orders-store.ts`     | Zustand: `orders` từ `OrderSync`                                               |
| `apps/web/src/store/connection-store.ts` | Zustand: socket snapshot, clientId, subscriptions, rate, faults, log           |
| `apps/web/src/realtime/runtime.ts`       | `startRealtime()` / `dispose`, switch event → action, object `realtime` (lệnh) |
| `apps/web/src/features/**`               | component nhỏ, mỗi cái một selector                                            |

## Important code

Store tự viết, toàn bộ phần lõi (`store/external-store.ts`):

```ts
export function createExternalStore<T>(initial: T): ExternalStore<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState(next) {
      const value = typeof next === 'function' ? (next as (prev: T) => T)(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach((listener) => listener());
    },
  };
}

export function useExternalStore<T, S>(store: ExternalStore<T>, selector: (state: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.getSnapshot()));
}
```

Update immutable từng dòng (`store/market-store.ts`). Các dòng khác giữ tham chiếu:

```ts
function patchRow(symbol: MarketSymbol, patch: MarketRow): void {
  useMarketStore.setState((s) => ({
    rows: { ...s.rows, [symbol]: { ...s.rows[symbol], ...patch } },
  }));
}
export const useQuote = (symbol: MarketSymbol) => useMarketStore((s) => s.rows[symbol]?.quote);
```

Selector trả boolean (`store/connection-store.ts`). Nút chỉ render lại khi câu trả lời đổi, không render theo RTT:

```ts
export const useIsOpen = () => useConnectionStore((s) => s.connection.state === 'CONNECTED');
```

Bộ đếm và snapshot là hai lớp riêng (`store/metrics-store.ts`):

```ts
countFrame(): void { received += 1; framesThisSecond += 1; }   // 1000 lần/s, không notify
publish(stats) { store.setState({ received, invalid, msgPerSec, ... }); } // 4 lần/s, object MỚI
```

Đếm render lúc commit, không notify (`useRenderCount`):

```ts
useEffect(() => {
  metrics.countRender(name);
}); // không có mảng deps: chạy sau mỗi commit
```

Pipeline ngoài React (`realtime/runtime.ts`), StrictMode-safe:

```ts
export function startRealtime(deps: RealtimeDeps = {}): () => void {
  current?.dispose();          // start lần hai thay thế lần một
  ...
  return runtime.dispose;      // App: useEffect(() => startRealtime(), [])
}
```

## Common mistakes

- **Selector tạo object mới**: `useMarketStore((s) => ({ q: s.rows.BTCUSDT?.quote }))`. Mỗi lần gọi ra object khác, React tưởng đã đổi, dẫn tới render vô hạn. Cách sửa: chọn từng field, hoặc dùng `useShallow` của Zustand.
- **Mutate state**: `s.rows.BTCUSDT.quote = q; setState(s)`. Tham chiếu không đổi, nên không ai render lại và UI đứng hình. Ngược lại, tạo lại **mọi** dòng thì mọi dòng render lại, mất tác dụng của selective subscription.
- **Lấy cả store**: `const s = useMarketStore()` không có selector, nên component render theo **mọi** thay đổi. Giống `useState` cũ.
- **`useEffect + setState` để đọc store**: có tearing, render hai lần (một lần giá cũ, một lần giá mới), dễ quên unsubscribe.
- **Đưa socket vào Context**: value đổi thì mọi consumer render lại. Context hợp với data ít đổi (theme, user), không hợp với giá.
- **Notify trong `useRenderCount`**: render → notify → bảng render → đếm → notify… thành vòng lặp vô hạn.
- **Quên dispose**: StrictMode mount hai lần. Không dispose thì sẽ có hai socket, hai heartbeat timer.

## Performance considerations

- Selective subscription giảm **số component** render, không giảm **số lần ghi store**. Ở 1000 msg/s, `MarketRow:BTCUSDT` vẫn có thể render lại theo mỗi frame. Lesson 09 gom (batch) và giữ giá mới nhất (coalesce) trước khi ghi store.
- Mỗi `setState` của Zustand gọi **mọi** listener của store, và mỗi listener chạy selector. Selector phải rẻ (đọc field, không `filter`/`sort` mảng lớn). Với N component và M update/s, chi phí là N×M lần gọi selector.
- Store nhỏ, tách theo domain (market / orders / connection) giúp listener của orders không bị gọi khi giá đổi.
- Metrics publish theo nhịp: đếm bằng biến thường (rẻ), React chỉ thấy 4 snapshot/s.
- Bảng Renders là công cụ đo: thấy số rồi mới tối ưu. `memo` / `useMemo` để Lesson 10, khi có số liệu chứng minh cần.

## Interview questions

1. Vì sao `setState` cho mỗi WebSocket message là vấn đề ở 1000 msg/s? Bạn sửa thế nào?
2. `useSyncExternalStore` giải quyết vấn đề gì mà `useEffect + useState` không giải được? Tearing là gì?
3. Vì sao `getSnapshot` phải trả cùng tham chiếu khi state không đổi? Nếu không thì chuyện gì xảy ra?
4. Zustand khác React Context thế nào về số lần render? Khi nào vẫn dùng Context?
5. Một selector trả `{ price, bid }`: lỗi gì, sửa ra sao?
6. Selective subscription có giảm số message cần xử lý không? Nếu không, kỹ thuật nào bổ sung?
7. Vì sao giữ WebSocket ngoài React thay vì trong `useEffect` của một component?

## Things I should remember

- Network frequency ≠ render frequency. Store là chỗ tách hai thứ này.
- uSES: `subscribe` + `getSnapshot` ổn định. Immutable update. Selector trả primitive hoặc tham chiếu có sẵn.
- Update một dòng thì giữ tham chiếu các dòng khác.
- Đếm bằng biến thường, publish snapshot theo nhịp.
- Transport và pipeline nằm trong TS thuần. React chỉ start/stop và đọc.

## Exercises

1. Trong `MarketRow`, thay `useQuote` bằng `useMarketStore((s) => s.rows)`. Mở bảng Renders ở 1000 msg/s: dòng ETH thay đổi thế nào? Giải thích.
2. Viết `useBidAsk(symbol)` trả về chuỗi `` `${bid} / ${ask}` ``. Có cần cache không? Vì sao (gợi ý: string là primitive, `Object.is` so theo giá trị)? Còn nếu trả `[bid, ask]` thì sao?
3. Viết lại `orders-store.ts` bằng `createExternalStore` thay Zustand. So số dòng code và cái bạn mất (devtools, middleware, `useShallow`).
4. Đổi `STATS_INTERVAL_MS` thành 16 rồi 1000. Bảng Recovery và RenderCounts phản ứng ra sao? Con số nào hợp lý cho người đọc?
5. Thử một selector trả object mới trong dev và đọc lỗi React đưa ra.
