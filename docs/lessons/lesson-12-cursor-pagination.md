# Lesson 12 — Cursor pagination + infinite scroll + đồng bộ REST/WS

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/10-cursor-pagination](../fintech/10-cursor-pagination.md)

## Mục tiêu

Lịch sử giao dịch (transaction = fill) đọc ngược theo trang bằng REST cursor `(createdAt, id)`, giao dịch mới đến qua WebSocket `TRANSACTION_CREATED`. Client gộp hai nguồn không trùng, không sai thứ tự. Danh sách cuộn vô hạn và virtualized. Thấy tận mắt lỗi của offset pagination.

## Đã làm

- Shared:
  - `protocol/transaction.ts`: `TransactionSchema`, `compareTransactionsNewestFirst`;
  - `rest/transactions.ts`: `TransactionsQuerySchema`, `TransactionsPageSchema` `{ data, nextCursor, hasMore, seq }`;
  - stream `transactions` + event `TRANSACTION_CREATED`; widget SDUI `transaction-history` (`visibleRows` 5..30).
- Api:
  - Prisma model `Transaction` (`Timestamptz(3)`, `seq` BIGSERIAL, index `(created_at DESC, id DESC)`), migration `20261202052348_transactions`;
  - `OrdersService.fill` ghi transaction trong cùng DB transaction, `OrderChange.transaction`;
  - `transactions/`: `cursor.ts` (base64url, validate), `TransactionsService.list` (keyset + offset demo, `LIMIT n+1`, REPEATABLE READ), `TransactionsController` (400), `TransactionEventPublisher`, `TransactionsModule`;
  - `seed-transactions.ts` + `src/seed.ts`, script `pnpm db:seed` (từ chối nếu đã có dữ liệu, `--force` để thêm);
  - layout default có thêm `tx-history`.
- Web:
  - `realtime/transaction-list.ts` (`mergeNewestFirst`), `realtime/transaction-sync.ts` (`TransactionSync`);
  - `api/transactions.ts`, `store/transactions-store.ts`, `metrics.transactions`, `describeTransactionNotice`;
  - `runtime.ts`: route stream `transactions`, `start()` khi WELCOME, `realtime.loadMoreTransactions` / `retryTransactions` / `setTransactionsMode`;
  - `TransactionHistory.tsx` (virtualized, infinite scroll, scroll anchoring, nút cursor/offset, dòng thống kê) + `TransactionRow.tsx` (`memo`).

## Quyết định

- Có chế độ `?mode=offset` chỉ để demo lỗi, và toggle trên UI (bạn đồng ý). Mode nằm trong cursor, nên chỉ trang đầu cần `mode`.
- Seed chạy tay bằng `pnpm db:seed`, không tự chạy khi api khởi động (bạn đồng ý).
- Có virtualization ngay lesson này (bạn chọn), dùng lại `@tanstack/react-virtual`. Vì vậy infinite scroll dựa trên index dòng cuối, không dùng IntersectionObserver.
- Transaction = fill, ghi trong `OrdersService.commit`, cùng DB transaction với order và `order_events`. Không tạo luồng ghi thứ hai.
- Stream `transactions` riêng, seq = `transactions.seq`. Gap thì tải lại head page.
- Head page **merge**, không replace (khác `OrderSync`). Hole thì reset.
- Response có thêm `seq` ngoài `{ data, nextCursor, hasMore }`, để biết live event nào đã nằm trong trang.
- Cursor base64url JSON, opaque, validate chặt (UUID, ISO round-trip, offset nguyên ≥ 0). Sai thì trả 400.
- `Timestamptz(3)` để cursor không mất độ chính xác.
- Query `OR` của Prisma thay cho row-value SQL thô: đọc dễ hơn, cùng nghĩa (row-value là bài tập).
- Không thêm dependency.

## Pitfall

- Import helper `tx()` từ một file `*.test.ts` khác làm các test của file đó chạy hai lần (web báo 159 thay vì 152). Đã chuyển helper sang `realtime/testing/transactions.ts`.
- Seed chạy sau khi đã có fill live: các dòng seed (cũ hơn về thời gian) nhận `seq` lớn hơn. Không sao, vì seq chỉ dùng phát hiện mất frame, còn thứ tự lịch sử là `(createdAt, id)`. Client đang mở sẽ thấy một gap seq rồi tự tải lại head.
- `created_at DEFAULT now()` là thời điểm **bắt đầu** DB transaction. Ở đây ghi tuần tự nên không sao. Nếu ghi song song thì thứ tự commit có thể khác thứ tự `created_at`.

## Test

- shared 44 (+12): query schema (coerce, giới hạn, mode), page schema (chặn float), sort (thời gian, tie-breaker id).
- api 105 (+31):
  - `cursor.spec.ts` (13): round-trip, URL-safe, 10 loại cursor rác;
  - `transactions.controller.spec.ts` (8): mặc định, decode, 400 với limit / mode / cursor / cursor mảng;
  - `transactions.service.spec.ts` (9, Postgres): đi hết trang không trùng, `LIMIT n+1` ở bội số, trùng ms, chèn giữa hai trang (cursor đúng, **offset trùng 3 dòng**), mode trong cursor, seq, bảng rỗng, seed;
  - `orders.service.spec.ts` (+1): fill ghi transaction, create/cancel thì không.
- web 152 (+19): `transaction-list.test.ts` (7), `transaction-sync.test.ts` (12: head, loadMore, chống gọi song song, live + dedupe, giữ event, gap merge giữ cursor sâu, hole reset, bỏ response cũ, seq cũ, lỗi trang, lỗi head có backoff).
- Typecheck, lint, build pass.
- Smoke trên dev server thật: đi 52 trang × 100 (5 108 dòng) trong khi simulator vẫn ghi, không trùng, đúng thứ tự, khoảng 1.2 s. `limit=0`, `limit=1000`, `cursor=xyz` đều trả 400. WS nhận `TRANSACTION_CREATED` seq 5110, 5111.
- **Chưa** xem widget trong trình duyệt thật (phiên không có công cụ trình duyệt).

## Quan sát

`pnpm db:up` → `pnpm db:seed` (một lần) → `pnpm dev` → http://localhost:5173.

1. Dashboard có widget **Transaction history** chiếm cả hàng. Dòng mới xuất hiện ở đầu khoảng 2 s một lần. **live** tăng.
2. Cuộn xuống: gần cuối thì **pages** tăng, **rows loaded** tăng 50, còn **rows in DOM** vẫn khoảng 30. Cuộn tới cuối: "end of history (… rows)".
3. Đang cuộn ở giữa mà có fill mới: dòng đang đọc không trượt (scroll anchoring).
4. Bấm **offset**: danh sách tải lại từ đầu. Cuộn chậm vài trang trong lúc fill đổ vào: **duplicates dropped** tăng (offset trả lại dòng đã thấy, merge chặn lại). Ở **cursor** thì không.
5. **Disconnect** rồi **Reconnect**: log có `transactions head page … duplicates dropped → LIVE`, danh sách giữ nguyên các trang đã tải.
6. Network tab: `/api/transactions?limit=50&mode=cursor`, rồi `?limit=50&cursor=eyJ0Ijoi…`.
7. Bảng **Renders**: `TransactionList` chỉ tăng khi có fill hoặc trang mới, không tăng theo market tick.

## Câu hỏi trong buổi

- (không có)
