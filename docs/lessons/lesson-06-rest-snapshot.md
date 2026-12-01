# Lesson 06 — REST snapshot + WebSocket incremental (Postgres + Prisma)

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/05-rest-websocket-sync](../fintech/05-rest-websocket-sync.md)

## Mục tiêu

Client lấy toàn bộ trạng thái qua REST (snapshot có seq), sau đó chỉ áp các WS event có `seq > snapshot.seq`. Event tới trong lúc chờ snapshot được giữ lại, không mất. Postgres và Prisma xuất hiện lần đầu, để lưu order cùng seq bền của chúng.

## Đã làm

- Hạ tầng:
  - `docker-compose.yml`: Postgres 17, cổng host **5433** (5432 đã có Postgres khác trên máy);
  - script init tạo `fintech_test`;
  - `.env.example`; script `db:up`, `db:migrate`, `db:deploy`.
- Prisma 7.10.1:
  - `schema.prisma` (`Order`, `OrderEvent`), migration `init_orders`, `prisma.config.ts`;
  - client sinh vào `apps/api/src/generated/` (git-ignore). Script `dev/build/test/typecheck` chạy `prisma generate` trước.
- Shared:
  - `OrderSchema`, stream `orders`, event `ORDER_UPDATED`;
  - `REPLAY_UNAVAILABLE` thay cho `MARKET_SNAPSHOT` (đã xoá);
  - `rest/`: `MarketSnapshotResponseSchema`, `OrdersSnapshotResponseSchema`.
- Api:
  - `PrismaService` / `PrismaModule`;
  - `OrdersService`: ghi tuần tự trong transaction, publish sau COMMIT, snapshot REPEATABLE READ;
  - `OrderSimulator`, `OrderEventPublisher`, `OrdersController` (`GET /api/orders`);
  - `MarketSnapshotController` (`GET /api/market/snapshot?symbol=`);
  - `main.ts` đọc `.env` và bật shutdown hooks.
- Web:
  - `api/http.ts` (`getJson` có validate), `api/market.ts`, `api/orders.ts`;
  - `StreamSync` có `SYNCING` + REST snapshot (khi subscribe lần đầu và khi `REPLAY_UNAVAILABLE`);
  - `OrderSync` mới; `OrdersTable`; panel có bộ đếm "dropped by snapshot".

## Quyết định

- Order được tạo, cập nhật thật trong DB bởi simulator (bạn chọn A).
- seq của stream `orders` = `order_events.seq` (BIGSERIAL), ghi cùng transaction với order (bạn chọn A). Restart không reset seq.
- Bạn yêu cầu dựng Docker và DB sẵn. Test DB chạy thật trên `fintech_test`:
  - không có `TEST_DATABASE_URL` thì test DB tự skip;
  - có URL nhưng Postgres tắt thì báo lỗi rõ ràng, không skip im lặng.
- Ghi tuần tự trong một process: thứ tự seq = thứ tự commit = thứ tự publish.
- `ORDER_UPDATED` chở **toàn bộ** order kèm `version`, nên áp dụng là idempotent.
- Orders không có replay. Mỗi WELCOME và mỗi gap đều lấy snapshot mới (nhỏ, chính xác).
- Market state vẫn ở RAM. REST snapshot đọc last-value cache và gửi kèm `epoch`.
- `RealtimeModule` không phụ thuộc DB (`OrdersModule` import nó, không có chiều ngược lại).
- Web không thêm `zod`. `getJson` chỉ cần `safeParse` của schema shared.
- Pin Prisma 7.10.1 vì tag `latest` trên npm là `8.0.0-rc` (bản thử).

## Pitfall

- Cổng 5432 đã bị container `postgres_server` của project khác chiếm. Chuyển sang 5433, không đụng container kia.
- pnpm chặn build script của `prisma` / `@prisma/engines`. Đã thêm hai gói này vào `allowBuilds`.
- Docker Desktop tự cập nhật và khởi động lại giữa buổi, nên migrate báo `P1001`. Chờ daemon lên lại rồi chạy tiếp.
- Bản đầu của `StreamSync.cancelFetch` reset `fetchAttempt`. Mỗi lần retry lại gọi `cancelFetch`, nên backoff không bao giờ tăng. Đã sửa: chỉ reset khi thành công hoặc khi mất kết nối.

## Test

- shared 25: `ORDER_UPDATED` chỉ hợp lệ trên stream `orders`, `REPLAY_UNAVAILABLE`.
- api 69:
  - `orders.service.spec.ts`, 8 test trên Postgres thật:
    - ghi order + event;
    - khớp một phần rồi toàn phần, decimal chính xác (0.1 + 0.2 = 0.3);
    - order đã kết thúc không đổi nữa;
    - snapshot newest-first kèm seq;
    - ghi đồng thời vẫn publish đúng thứ tự, không lỗ;
    - snapshot chụp giữa lúc ghi vẫn nhất quán.
  - `order-simulator.spec.ts`: 3 test.
  - Gateway: `REPLAY_UNAVAILABLE`, `GET /market/snapshot` (epoch khớp WELCOME, seq nối tiếp WS, 400 khi symbol sai).
- web 64:
  - `stream-sync.test.ts`, 10 test mới: SYNCING giữ frame, bỏ ≤ seq, lỗ sau snapshot → RESYNC, `REPLAY_UNAVAILABLE`, response cũ, epoch lệch, retry, abort, reconnect không fetch lại;
  - `order-sync.test.ts`: 7 test.
- Smoke với api đang chạy:
  - snapshot orders seq 276, sau đó WS gửi 277..281 liên tục;
  - epoch của REST khớp WELCOME;
  - symbol sai trả 400; `/api/orders` qua Vite proxy trả 200.

## Quan sát

`pnpm db:up` (lần đầu: `pnpm db:deploy`), rồi `pnpm dev` → http://localhost:5173

1. Mục **Orders**: status `LIVE`, `last seq` tăng mỗi ~1.5 s, các dòng đổi `NEW → PARTIALLY_FILLED → FILLED`, cột `v` tăng. Log có `orders REST snapshot at seq N … dropped K`.
2. Tick BTCUSDT: log hiện `market:BTCUSDT REST snapshot (initial) at seq N`. Bảng stream thoáng hiện `SYNCING`, sau đó `LIVE`.
3. Chọn 1000 msg/s rồi bấm **Freeze** (~8 s). Log hiện `REPLAY_UNAVAILABLE … → GET /api/market/snapshot`, rồi `REST snapshot (replay-unavailable) … dropped X held frames`.
4. Bấm **Simulate Network Failure**: sau khi reconnect, orders lấy snapshot mới. `dropped by snapshot` có thể tăng.
5. Restart api: `last seq` của orders chạy **tiếp** (seq từ DB). Market seq về số nhỏ (epoch mới).
6. `pnpm --filter @fintech/api db:studio` để xem bảng `orders` và `order_events`.

## Câu hỏi trong buổi

(không có)
