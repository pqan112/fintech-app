# Cursor pagination + infinite scroll + đồng bộ REST/WS

> Lesson 12: lịch sử giao dịch đọc bằng REST cursor pagination (quá khứ), giao dịch mới đến qua WebSocket `TRANSACTION_CREATED` (hiện tại), client gộp hai nguồn thành một danh sách, cuộn vô hạn và virtualized.
>
> Code: `apps/api/src/transactions/` (`cursor.ts`, `transactions.service.ts`, `transactions.controller.ts`, `transaction-event-publisher.ts`, `seed-transactions.ts`), `apps/api/src/orders/orders.service.ts` (`fill` ghi transaction), `packages/shared/src/rest/transactions.ts`, `packages/shared/src/protocol/transaction.ts`, `apps/web/src/realtime/transaction-list.ts`, `apps/web/src/realtime/transaction-sync.ts`, `apps/web/src/features/sdui/widgets/TransactionHistory.tsx`.
>
> Bản tóm tắt theo lesson: [lesson-12-cursor-pagination](../lessons/lesson-12-cursor-pagination.md).

## Thuật ngữ (đọc trước)

REST snapshot, seq, gap, "subscribe trước, fetch sau": xem [05-rest-websocket-sync](05-rest-websocket-sync.md). Virtualization, `memo`, selector: xem [08-react-external-store](08-react-external-store.md). Database transaction, REPEATABLE READ, BIGSERIAL: xem [05-rest-websocket-sync](05-rest-websocket-sync.md).

### Phân trang

- **Pagination (phân trang)**: chia danh sách dài thành nhiều lần lấy, mỗi lần một "trang" (ví dụ 50 dòng). Không ai tải 5 triệu dòng sao kê một lần.
- **Offset pagination**: `LIMIT 50 OFFSET 100` = "bỏ 100 dòng đầu, lấy 50 dòng tiếp". Giống câu "đọc từ dòng thứ 101". Vị trí tính bằng **số thứ tự**, nên dòng mới chen lên đầu làm mọi dòng tụt xuống.
- **Cursor / keyset pagination**: trang sau = "các dòng đứng **sau** dòng cuối tôi đã thấy" theo khoá sắp xếp. Giống kẹp sách: kẹp nằm ở một **trang giấy cụ thể**, ai chèn thêm trang vào đầu sách thì kẹp vẫn ở đúng chỗ.
- **Cursor**: chuỗi đánh dấu "trang trước dừng ở đâu". Ở repo này là `(createdAt, id)` của dòng cuối trang, mã hoá base64url.
- **Opaque cursor (cursor mờ)**: client coi cursor là chuỗi bí ẩn, chỉ lưu và gửi lại, không đọc, không tự tạo. Nhờ vậy server đổi nội dung cursor (thêm trường, đổi cách sắp xếp) mà không làm hỏng client. _Mờ_ không phải _bí mật_: ai cũng decode base64 được, nên không bỏ gì riêng tư vào.
- **base64url**: base64 dùng `-` và `_` thay `+` và `/`, không có `=`. Đặt thẳng vào URL được mà không cần escape.
- **Sort key (khoá sắp xếp)**: các cột quyết định thứ tự dòng. Ở đây là `created_at DESC, id DESC`.
- **Stable / total order (thứ tự ổn định, toàn phần)**: mọi cặp dòng đều có thứ tự rõ ràng và không đổi giữa hai lần query. `created_at` một mình **không** đủ, vì hai fill có thể trùng mili giây. `id` là **tie-breaker** (cột phân xử khi hoà).
- **Tie-breaker**: cột phụ dùng khi cột chính bằng nhau. Giống xếp hạng thi: bằng điểm thì xét theo số báo danh.
- **Row-value comparison**: `(created_at, id) < ($1, $2)` trong SQL, so sánh từng cặp như so sánh từ điển. Prisma không viết được, nên repo viết thành `created_at < $1 OR (created_at = $1 AND id < $2)`, cùng nghĩa.
- **`LIMIT n + 1`**: lấy dư một dòng. Có dòng thứ n+1 thì `hasMore = true`, rồi bỏ nó đi. Không cần `COUNT(*)` cả bảng.
- **`hasMore` / `nextCursor`**: "còn trang cũ hơn không" và "gửi cái này để lấy trang đó". Trang cuối: `hasMore: false`, `nextCursor: null`.
- **Seed (dữ liệu mồi)**: dữ liệu giả tạo sẵn trong DB để có cái mà xem. Ở đây là khoảng 5 000 giao dịch quá khứ.

### Giao diện

- **Infinite scroll (cuộn vô hạn)**: cuộn gần hết danh sách thì tự tải trang tiếp, không có nút "Next".
- **Prefetch threshold**: tải trước khi chạm đáy. Ở đây là còn 20 dòng thì gọi trang sau, nên người dùng hiếm khi thấy "loading…".
- **IntersectionObserver**: API trình duyệt báo khi một element lọt vào màn hình. Cách phổ biến cho list thường: đặt một element "lính gác" ở cuối, thấy nó thì tải trang tiếp. Repo **không** dùng (xem Core concept).
- **Scroll anchoring (neo cuộn)**: khi thêm dòng phía trên vùng đang đọc, chỉnh `scrollTop` để dòng đang đọc đứng yên. Không có nó, mỗi fill mới làm danh sách trượt xuống một dòng ngay dưới mắt người đọc.

### Fintech

- **Transaction (giao dịch, ở đây = fill)**: một lần lệnh được khớp, gồm giá, khối lượng và thành tiền. Chỉ thêm, không bao giờ sửa (append-only), như một dòng sao kê ngân hàng. **Hai nghĩa của từ "transaction"**: _giao dịch_ (dòng trong bảng `transactions`) và _database transaction_ (`BEGIN … COMMIT`). Doc này nói rõ nghĩa nào mỗi khi dùng.
- **Fill / execution (khớp lệnh)**: lệnh 0.3 BTC có thể khớp 0.1 rồi 0.2, tức là hai fill, hai transaction.
- **Amount (thành tiền)**: price × quantity, tính bằng decimal chính xác trên server.

## What I learned

- Cursor pagination trả lời câu "các dòng **sau vị trí này**". Offset trả lời câu "các dòng **từ số thứ tự này**". Khi dữ liệu thay đổi giữa hai trang, chỉ câu thứ nhất còn đúng.
- Khoá sắp xếp phải **duy nhất**. `(createdAt, id)` thì đúng, `createdAt` một mình thì sai, và sai một cách khó thấy (chỉ khi hai dòng trùng mili giây).
- Độ chính xác của khoá phải đi trọn đường DB → JSON → JS `Date` → JSON → DB. Postgres mặc định lưu micro giây, JS chỉ có mili giây, nên dùng `Timestamptz(3)`.
- REST và WS là **hai nguồn của cùng một danh sách**. Hai luật làm chúng gộp được: dedupe theo `id`, chèn theo khoá sắp xếp (không "đẩy lên đầu").
- Head page (trang mới nhất) dùng để **merge**, không để **replace** như orders snapshot. Ngoại lệ là "hole": khi offline quá lâu thì reset.
- Với list virtualized, "gần cuối chưa?" là phép so sánh index, không cần IntersectionObserver.

## Why this matters in Fintech

- **Sao kê là dữ liệu tiền.** Một dòng hiện hai lần thì người dùng thấy "bị trừ tiền hai lần" và gọi tổng đài. Một dòng bị thiếu thì đối soát (reconciliation) sai. Offset pagination gây ra **cả hai** lỗi khi dữ liệu đổi giữa hai trang: thêm dòng gây trùng, xoá dòng gây thiếu.
- **Lịch sử rất dài và luôn tăng.** Một tài khoản active có hàng triệu fill. `OFFSET 1000000` buộc Postgres đọc rồi vứt một triệu dòng. Cursor nhảy thẳng tới vị trí cần đọc qua index, nên trang 1000 rẻ như trang 1.
- **Dữ liệu chảy liên tục.** Đang cuộn xem lịch sử thì lệnh vẫn đang khớp. Đây đúng là tình huống offset hỏng, và là tình huống bình thường của app trading.
- **Cursor là input không tin được.** Nó đến từ client. Decode phải validate chặt: sai thì trả 400, không bao giờ âm thầm trả trang 1. Nếu trả trang 1, client sẽ tưởng đó là trang 2 và hiện lặp.

## Core concept

### Offset hỏng thế nào (con số cụ thể)

```text
Trước:   [j i h g f] [e d c b a]          page size 5
         page 1 = OFFSET 0 → j i h g f
         3 fill mới: m l k
Sau:     [m l k j i] [h g f e d] [c b a]
         page 2 = OFFSET 5 → h g f e d   ← h g f đã thấy ở page 1: TRÙNG 3 dòng

Cursor:  page 1 kết thúc ở f → cursor = (f.createdAt, f.id)
         page 2 = WHERE (created_at, id) < cursor → e d c b a   ← đúng, k l m không ảnh hưởng
```

Test `apps/api/src/transactions/transactions.service.spec.ts` chạy đúng kịch bản này trên Postgres thật, ở cả hai chế độ.

### Vì sao cần `id` trong khoá

```text
created_at              id
10:00:00.123            ff…
10:00:00.123            5c…   ← trang 1 dừng ở đây, cursor chỉ có createdAt = .123
10:00:00.123            0a…
```

Nếu cursor chỉ có `createdAt`: `WHERE created_at < .123` sẽ **bỏ sót** `0a`, còn `<= .123` sẽ **lặp lại** `ff` và `5c`. Thêm `id` thì vị trí là duy nhất. Seed cố tình cho khoảng 10% fill trùng mili giây để kiểm điều này.

### Hai nguồn, một danh sách

```text
            mới nhất ┌─────────────────────────┐
  WS live ─────────► │ TRANSACTION_CREATED     │  seq-check, merge ở đầu
                     ├─────────────────────────┤
  head page ───────► │ GET ?limit=50           │  mỗi socket mới + sau gap: MERGE
                     ├─────────────────────────┤
  older pages ─────► │ GET ?cursor=…           │  infinite scroll: loadMore()
             cũ nhất └─────────────────────────┘
```

Luật của client (`apps/web/src/realtime/transaction-sync.ts`):

1. Mọi dòng vào danh sách đều qua `mergeNewestFirst`: bỏ id đã có, chèn đúng vị trí `(createdAt, id)`.
2. Socket mới (WELCOME): giữ live event lại, tải head page, merge, rồi xả các event có `seq > page.seq`. Giống `OrderSync`.
3. Gap seq: tải lại head page và **merge**. Không replace, vì replace sẽ vứt các trang cũ người dùng đã cuộn tới.
4. **Hole**: head page có `hasMore` nhưng dòng cũ nhất của nó vẫn **mới hơn** dòng mới nhất ta đang có. Phần ở giữa là không biết. Merge vào sẽ ra một danh sách **trông** đầy đủ nhưng thiếu. Khi đó reset: danh sách = head page, cuộn để tải lại phần cũ.
5. Mỗi lúc chỉ một request `loadMore`. Hai request cùng cursor sẽ tải cùng một trang hai lần.
6. Mỗi lần reset (đổi mode, hole) tăng `generation`. Response trang cũ của danh sách trước bị bỏ.

### Vì sao không dùng IntersectionObserver

List đã virtualized (Lesson 10): chỉ khoảng 30 dòng nằm trong DOM. Element "lính gác" ở cuối chỉ tồn tại khi đã cuộn tới đó, và virtualizer đã biết index dòng cuối đang hiện. Vì vậy điều kiện chỉ là `lastIndex >= rows.length - 20`. Với list thường (không virtualized), IntersectionObserver là lựa chọn đúng: không phải nghe sự kiện scroll, trình duyệt tự báo.

## Architecture

```text
OrderSimulator ──fill──► OrdersService.commit()            (apps/api/src/orders/orders.service.ts)
                          BEGIN
                            UPDATE orders
                            INSERT order_events  RETURNING seq   → "orders" stream
                            INSERT transactions  RETURNING seq   → "transactions" stream
                          COMMIT
                          ├─► OrderEventPublisher        ORDER_UPDATED
                          └─► TransactionEventPublisher  TRANSACTION_CREATED ──WS──┐
                                                                                    │
GET /api/transactions?limit&cursor&mode ◄── REST ──┐                                │
  TransactionsController: validate (400)           │                                ▼
  TransactionsService.list: REPEATABLE READ        │                  FaultInjector → isTransactionStreamEvent
    findMany(where cursor, LIMIT n+1) + max(seq)   │                                │
  → { data, nextCursor, hasMore, seq }             └──────────── TransactionSync ◄──┘
                                                                  │ mergeNewestFirst
                                                                  ▼
                                                     transactions-store (Zustand)
                                                                  ▼
                                    TransactionHistory widget (SDUI "transaction-history")
                                    virtualized + infinite scroll + scroll anchoring
```

Hai stream, hai seq: `orders` (`order_events.seq`) và `transactions` (`transactions.seq`). Cùng một fill thì hai dòng được commit cùng nhau, nhưng thuộc hai stream riêng.

## Implementation

| Phần     | File                                                                                                    | Việc                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Contract | `packages/shared/src/protocol/transaction.ts`                                                           | `TransactionSchema`, `compareTransactionsNewestFirst` (dùng chung client + test) |
| Contract | `packages/shared/src/rest/transactions.ts`                                                              | `TransactionsQuerySchema` (coerce limit 1..100), `TransactionsPageSchema`        |
| Contract | `packages/shared/src/protocol/server-events.ts`, `streams.ts`                                           | `TRANSACTION_CREATED`, stream `transactions`                                     |
| DB       | `apps/api/prisma/schema.prisma` + migration `20261202052348_transactions`                               | bảng `transactions`, `Timestamptz(3)`, index `(created_at DESC, id DESC)`        |
| Ghi      | `apps/api/src/orders/orders.service.ts`                                                                 | `fill` trả về `executed`, `commit` INSERT transaction trong cùng DB transaction  |
| Đọc      | `apps/api/src/transactions/transactions.service.ts`                                                     | keyset + offset (demo), `LIMIT n+1`                                              |
| Edge     | `apps/api/src/transactions/transactions.controller.ts`, `cursor.ts`                                     | validate query, decode cursor, 400                                               |
| WS       | `apps/api/src/transactions/transaction-event-publisher.ts`                                              | publish sau COMMIT                                                               |
| Seed     | `apps/api/src/transactions/seed-transactions.ts`, `src/seed.ts`                                         | `pnpm db:seed` (khoảng 5 000 dòng, có dòng trùng ms)                             |
| Client   | `apps/web/src/realtime/transaction-list.ts`                                                             | merge hai list đã sắp xếp, dedupe                                                |
| Client   | `apps/web/src/realtime/transaction-sync.ts`                                                             | head / loadMore / live / gap / hole / mode                                       |
| Client   | `apps/web/src/api/transactions.ts`, `store/transactions-store.ts`, `runtime.ts`                         | REST client, store, nối pipeline                                                 |
| UI       | `apps/web/src/features/sdui/widgets/TransactionHistory.tsx`, `features/transactions/TransactionRow.tsx` | virtualized, infinite scroll, scroll anchoring, toggle cursor/offset             |

## Important code

### Query keyset (`apps/api/src/transactions/transactions.service.ts`)

```ts
const where: Prisma.TransactionWhereInput =
  cursor?.kind === 'key'
    ? {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }
    : {};
// ...
orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
take: limit + 1,
```

`ORDER BY` và `WHERE` phải dùng **cùng** khoá theo **cùng** chiều. Index `(created_at DESC, id DESC)` khớp đúng thứ tự đó.

### Cursor là input không tin được (`apps/api/src/transactions/cursor.ts`)

```ts
const createdAt = new Date(t);
// Round-trip check: rejects "2026-13-45", "yesterday", and any non-canonical form.
if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== t) return null;
```

Controller: decode ra `null` thì trả `400 cursor: invalid`. Id phải là UUID, offset phải là số nguyên ≥ 0.

### Fill và transaction commit cùng nhau (`apps/api/src/orders/orders.service.ts`)

```ts
if (!executed) return { seq: Number(event.seq), order };
const txRow = await tx.transaction.create({
  data: {
    orderId: row.id,
    symbol: row.symbol,
    side: row.side,
    price: row.price,
    quantity: executed,
    amount: row.price.times(executed),
  },
});
```

Không bao giờ có lúc order báo "đã khớp 0.3" mà lịch sử thiếu fill đó, hoặc ngược lại.

### Merge (`apps/web/src/realtime/transaction-list.ts`)

```ts
for (const t of incoming) {
  if (known.has(t.id)) continue;
  known.add(t.id); // also catches the same id twice inside `incoming`
  fresh.push(t);
}
// ... rồi merge hai mảng đã sắp xếp: O(n + m), không sort lại cả list
```

Không có gì mới thì trả về **cùng** mảng cũ: Zustand thấy cùng tham chiếu, list không render lại.

### Hole (`apps/web/src/realtime/transaction-sync.ts`, `applyHead`)

```ts
const hole =
  this.loaded &&
  page.hasMore &&
  oldestOfPage !== undefined &&
  newestKnown !== undefined &&
  compareTransactionsNewestFirst(oldestOfPage, newestKnown) < 0;
```

### Infinite scroll trên list virtualized (`TransactionHistory.tsx`)

```ts
useEffect(() => {
  if (hasMore && !loadingMore && !error && lastIndex >= rows.length - PREFETCH_ROWS) {
    realtime.loadMoreTransactions();
  }
}, [lastIndex, rows.length, hasMore, loadingMore, error]);
```

`error` chặn vòng lặp: lỗi 500 không làm effect gọi lại liên tục. Người dùng bấm "retry".

## Common mistakes

- **Sắp theo `createdAt` không có tie-breaker.** Dòng trùng ms bị lặp hoặc mất ở ranh giới trang. Lỗi chỉ hiện khi có tải.
- **`ORDER BY` và `WHERE` lệch nhau** (ví dụ sort `DESC` mà so `>`). Kết quả là lấy ngược chiều, lặp trang 1 mãi.
- **Mất độ chính xác của cursor.** Lưu micro giây (Postgres mặc định), đưa ra JS (ms), gửi lại: `.123456` thành `.123`, và `< .123` bỏ sót các dòng `.123xxx`. Repo dùng `Timestamptz(3)`.
- **Cursor không opaque.** Client tự build `?after=2026-12-02T10:00:00Z`. Server đổi khoá sắp xếp là client hỏng.
- **Cursor rác thì trả trang 1.** Client tưởng là trang tiếp, hiện lặp. Phải trả 400.
- **Head page replace danh sách** (copy từ logic snapshot của orders). Người dùng đang ở trang 10 bị kéo về trang 1 mỗi lần reconnect.
- **Live event "push lên đầu"** thay vì chèn theo khoá. Event bị delay hoặc replay nằm sai chỗ.
- **Không dedupe.** Fill đến qua WS, rồi lại có trong head page sau reconnect: hiện hai lần.
- **Hai `loadMore` song song** (scroll event bắn liên tục): cùng cursor, cùng trang, tải hai lần.
- **Response của danh sách cũ** (sau khi đổi filter/mode) được áp vào danh sách mới.
- **`COUNT(*)` để tính `hasMore`** hay tổng số trang: chậm trên bảng lớn và sai ngay khi có dòng mới. `LIMIT n+1` là đủ.
- **Gọi cursor pagination là tính năng của WebSocket.** Sai: cursor là query lịch sử qua REST, WS chỉ đẩy event mới.

## Performance considerations

- Keyset dùng index `(created_at DESC, id DESC)`: Postgres seek tới cursor rồi đọc `limit+1` dòng. Chi phí không phụ thuộc trang thứ mấy. Offset phải đọc và bỏ `offset` dòng: trang càng sâu càng chậm.
- Smoke test (Lesson 12, máy dev): đi hết 52 trang × 100 dòng (5 108 dòng) qua proxy Vite trong khoảng 1.2 s, trong lúc simulator vẫn ghi. Không trùng, đúng thứ tự.
- Dạng `OR` mà Prisma sinh ra thường vẫn dùng được index. Nếu `EXPLAIN` cho thấy không, viết `$queryRaw` với row-value `(created_at, id) < ($1, $2)` (bài tập 3).
- Client merge là O(n + m), và chỉ tạo mảng mới khi có dòng mới. Live fill chỉ đánh thức `TransactionList`, không đánh thức widget khác (store riêng).
- Virtualization: vài nghìn dòng đã tải nhưng chỉ khoảng `visibleRows + 2 × overscan` dòng trong DOM. `TransactionRow` được `memo` và key theo `id`, nên prepend một dòng không render lại các dòng khác.
- `hasMore` không cần `COUNT(*)`. Muốn hiện "tổng N giao dịch" thì phải là endpoint riêng, có cache, và chấp nhận số gần đúng.

## Interview questions

1. Offset pagination sai thế nào khi có dòng mới được chèn? Khi có dòng bị xoá?
2. Vì sao cursor phải có `id` ngoài `createdAt`? Cho ví dụ dữ liệu làm hỏng cursor chỉ có `createdAt`.
3. "Opaque cursor" là gì? Vì sao không để client gửi `?after=<timestamp>`?
4. Làm sao biết `hasMore` mà không `COUNT(*)`?
5. Vì sao keyset nhanh đều ở mọi trang còn offset thì chậm dần? Index nào cần có?
6. Danh sách gộp từ REST và WebSocket: làm sao tránh trùng và sai thứ tự?
7. Sau reconnect, nên replace hay merge trang mới nhất? Khi nào merge là sai?
8. Infinite scroll trên list virtualized: phát hiện "gần cuối" thế nào? Khi nào dùng IntersectionObserver?
9. Hai request `loadMore` song song gây ra gì? Chặn thế nào?
10. Vì sao fill và dòng transaction phải ghi trong cùng một database transaction?
11. Đặt độ chính xác của `created_at` thế nào cho cursor? Chuyện gì xảy ra với micro giây?
12. Cursor pagination có phải tính năng của WebSocket không?

## Things I should remember

- **REST cursor = quá khứ. WebSocket = hiện tại.** Client gộp hai nguồn: dedupe theo id, chèn theo khoá.
- Khoá sắp xếp phải duy nhất và có index đúng chiều: `(created_at DESC, id DESC)`.
- `LIMIT n+1` cho `hasMore`. Cursor là dòng **cuối** của trang.
- Cursor opaque, nhưng vẫn validate như mọi input khác: sai thì trả 400.
- Head page: merge, trừ khi có hole thì reset.
- Mỗi lúc một `loadMore`. Reset thì tăng `generation`.
- Độ chính xác thời gian: ms ở mọi nơi.

## Exercises

1. Mở app, bấm **offset**, cuộn nhanh xuống vài trang trong lúc fill đổ vào (đặt rate cao không giúp gì, fill đến khoảng 2 s/lần, nên hãy cuộn chậm). Xem **duplicates dropped** tăng. Đổi sang **cursor**, làm lại: chỉ tăng khi head refetch.
2. Bỏ `id` khỏi `orderBy` và cursor trong `transactions.service.ts`, chạy `pnpm --filter @fintech/api test`: test "SAME createdAt" phải fail. Giải thích vì sao.
3. `EXPLAIN ANALYZE` câu query của trang 40 ở hai chế độ (`pnpm db:studio` hoặc `psql`). So sánh "rows removed" và thời gian. Thử viết lại bằng row-value `(created_at, id) < ($1, $2)` với `$queryRaw`.
4. Thêm filter `?symbol=BTCUSDT`. Cursor phải nhớ filter không? Index nào cần thêm? Điều gì xảy ra nếu client đổi filter nhưng gửi cursor cũ?
5. Thêm cursor "về phía mới hơn" (`prevCursor`) để mở lịch sử tại một ngày cụ thể rồi cuộn lên.
6. Giả lập hole: tắt api 2 phút (khoảng 50 fill), bật lại, xem log "HOLE" và **resets** tăng. Rồi nghĩ: thay vì reset, làm sao tải **phần ở giữa** (gợi ý: query `created_at > newestKnown` theo chiều tăng)?
7. Thay infinite scroll bằng IntersectionObserver trên list **không** virtualized. So sánh số node DOM sau 20 trang.
8. Cursor có hạn dùng: thêm `exp` vào cursor và ký HMAC để client không sửa được. Khi nào cần (ví dụ cursor chứa `userId`)?
