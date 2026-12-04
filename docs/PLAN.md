# PLAN — tiến độ học

Mở file này đầu mỗi buổi học để biết: đã làm gì, đang ở đâu, làm gì tiếp.
Cập nhật mỗi khi xong một lesson (skill `lesson-finish`).

## Trạng thái hiện tại

- **Lesson đang làm:** — (Lesson 15 xong, chờ commit)
- **Lesson tiếp theo:** — (hết roadmap). Migration Socket.IO đã merge vào `main` (PR #1).
- **Chạy app:** `pnpm db:up` (lần đầu thêm `pnpm db:seed` cho lịch sử giao dịch) (Postgres ở cổng **5433**) → `pnpm dev` → web http://localhost:5173, api http://localhost:4000/api, ws ws://localhost:4000/ws

## Roadmap

| #   | Lesson                                                         | Trạng thái | Doc (lesson · fintech)                                                                                                           | Commit    |
| --- | -------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 00  | Setup: monorepo, tooling, rules/skills, graphify, memory graph | ✅ done    | —                                                                                                                                | `707fe88` |
| 01  | Native WebSocket cơ bản                                        | ✅ done    | [L01](lessons/lesson-01-websocket-basics.md) · [01](fintech/01-websocket-basics.md)                                              | `3546612` |
| 02  | Typed message protocol + market events                         | ✅ done    | [L02](lessons/lesson-02-message-protocol.md) · [02](fintech/02-message-protocol.md)                                              | `c56ac99` |
| 03  | Mock market-data engine + live price                           | ✅ done    | [L03](lessons/lesson-03-mock-market-engine.md) · [07](fintech/07-websocket-performance.md), [02](fintech/02-message-protocol.md) | `59d0a11` |
| 04  | Connection lifecycle + reconnect + backoff + jitter            | ✅ done    | [L04](lessons/lesson-04-reconnect.md) · [03](fintech/03-reconnection.md)                                                         | `0e2392d` |
| 05  | Sequence numbers + gap detection + replay                      | ✅ done    | [L05](lessons/lesson-05-sequence-replay.md) · [04](fintech/04-sequence-and-replay.md)                                            | `e3abd55` |
| 06  | REST snapshot + WS incremental (Postgres + Prisma)             | ✅ done    | [L06](lessons/lesson-06-rest-snapshot.md) · [05](fintech/05-rest-websocket-sync.md)                                              | `ff1168e` |
| 07  | Zustand + external store + useSyncExternalStore                | ✅ done    | [L07](lessons/lesson-07-external-store.md) · [08](fintech/08-react-external-store.md)                                            | `61d4630` |
| 08  | Server-driven UI                                               | ✅ done    | [L08](lessons/lesson-08-server-driven-ui.md) · [06](fintech/06-dynamic-ui.md)                                                    | `50e56b6` |
| 09  | High-frequency: batching/coalescing/throttling                 | ✅ done    | [L09](lessons/lesson-09-batching.md) · [07](fintech/07-websocket-performance.md)                                                 | `5bb9465` |
| 10  | Rendering perf + selective subscriptions + virtualization      | ✅ done    | [L10](lessons/lesson-10-rendering-performance.md) · [08](fintech/08-react-external-store.md)                                     | `717bb5a` |
| 11  | requestAnimationFrame + chart                                  | ✅ done    | [L11](lessons/lesson-11-raf-chart.md) · [09](fintech/09-request-animation-frame.md)                                              | `e2b4559` |
| 12  | Cursor pagination + infinite scroll                            | ✅ done    | [L12](lessons/lesson-12-cursor-pagination.md) · [10](fintech/10-cursor-pagination.md)                                            | `641f95c` |
| 13  | Socket.IO comparison                                           | ✅ done    | [L13](lessons/lesson-13-socketio-comparison.md) · [11](fintech/11-production-considerations.md)                                  | `6c80f13` |
| 14  | Production considerations + final review                       | ✅ done    | [L14](lessons/lesson-14-production.md) · [11](fintech/11-production-considerations.md)                                           | `df745c0` |
| 15  | Testing real-time (tầng test, mock, convergence, flaky)        | ✅ done    | [L15](lessons/lesson-15-testing-realtime.md) · [12](fintech/12-testing-realtime.md)                                              |           |

## Nhật ký

### 2026-12-03 — Lesson 15

**Đã làm**

- Convergence test (`apps/web/src/realtime/convergence.test.ts`): pipeline client thật, server Socket.IO giả có buffer replay (`testing/scripted-market.ts`), Drop 5% + Delay 10% với seed, 400 frame. Kết quả: quote khớp server, mỗi trade đếm đúng một lần, chỉ 1 snapshot. Thêm test tail loss.
- `RealtimeDeps.faultRandom` (runtime.ts), `testing/seeded-random.ts`.
- Leak test: 3 lần reconnect không nhân đôi listener.
- Api: `eventually()` trong `io-test-app.ts`, bỏ 2 chỗ sleep cố định dùng để chờ việc sẽ xảy ra.
- Topic doc mới [12-testing-realtime](fintech/12-testing-realtime.md). Rule docs và skill lesson-start nâng lên lesson 01–15, topic 01–12.
- Test: web 144 (+3). Spec realtime api 48 pass. Typecheck, lint pass. Mutation thủ công (bỏ replay, cho duplicate qua) làm test fail đúng như mong đợi.

**Quyết định quan trọng**

- Thêm Lesson 15 và topic doc mới (bạn chọn). Làm trên `main` (bạn chọn).
- Mock nguồn dữ liệu (REST, rAF, xúc xắc, giá), không mock `socket.io-client`.
- Convergence test kiểm tra trạng thái cuối và bằng chứng lỗi đã xảy ra, không kiểm tra thứ tự recovery.

**Câu hỏi của user trong buổi học**

- Test WebSocket khác app thường ở đâu → [fintech/12](fintech/12-testing-realtime.md) Q1.
- Dùng mock data hay sao → [fintech/12](fintech/12-testing-realtime.md) Q2.

**Chưa làm / để sau**

- Toàn bộ suite api chưa chạy được vì Docker không chạy (`P1001 localhost:5433`). Chạy `pnpm db:up && pnpm test` trước khi commit.
- `runtime.test.ts` còn `delivered = sleep(30)` (bài tập 1 trong doc 12). Playwright và load test: bài tập.

### 2026-12-02 — Migration Socket.IO (branch `refactor/socketio`)

**Đã làm**

- Mỗi lệnh là một event + ack, server push qua một event `'event'`. Room cho subscription. `SocketClient` thay `WsClient` + `ConnectionManager`. Lệnh offline bị từ chối ngay.
- Test api 121, web 141 (server Socket.IO thật). Smoke test trên api thật pass.
- Số dòng: 13 202 → 12 918. Client transport 481 → 338. Server realtime 466 → 556.

**Quyết định quan trọng**

- Một lệnh một event + ack (bạn chọn). Tắt `connectionStateRecovery`. Giữ seq, replay, snapshot, zod.

**Câu hỏi của user trong buổi học**

- Socket.IO có làm code ngắn hơn không: client có, server không, phần seq giữ nguyên.

**Chưa làm / để sau**

- Đo bundle trước/sau (sau migrate: JS gzip 140.6 KB).

### 2026-12-02 — Lesson 14

**Đã làm**

- Bảo vệ ở biên: Origin allowlist qua `verifyClient` (401), `maxPayload` 16 KB (1009), token bucket 40/20 lệnh/s trước parse (`ERROR RATE_LIMITED` một lần, 100 lần liên tiếp → 1008), slow consumer (bỏ frame stream > 1 MB, cắt > 8 MB).
- Observability: `ServerMetrics` + `GET /api/metrics` (frame/byte vào ra, rejected, rate limited, origin rejected, slow dropped, event loop lag, RAM); `GET /api/health/ready` (`SELECT 1`, 1 s, 503).
- Web: bảng Server poll 2 s, nút Spam 60/200.
- Doc 11 phần Lesson 14: auth ticket, scaling nhiều server, review kiến trúc cuối, Prometheus. README có sơ đồ kiến trúc.
- Test: shared 44, api 124 (+19), web 152, socketio-demo 10. Typecheck, lint pass. Chạy tay: Origin lạ 401, ready 200, client không đọc bị bỏ 497 frame.

**Quyết định quan trọng**

- Auth và scaling chỉ thiết kế trong doc; metrics JSON; slow consumer 1 MB / 8 MB (user đồng ý mặc định).
- Rate limit trước parse; bỏ frame được vì đã có seq.

**Câu hỏi của user trong buổi học**

- (không có câu hỏi về kiến thức). User muốn đổi app chính sang Socket.IO để thấy code gọn hơn → quyết định: làm xong Lesson 14 trước, migrate trong một PR riêng.

**Chưa làm / để sau**

- PR migrate sang Socket.IO (giữ seq, zod, snapshot; đo số dòng trước/sau).
- Ticket auth, Prometheus text, epoch cho seq: bài tập 11, 12 trong doc 11.

### 2026-12-02 — Lesson 13

**Đã làm**

- Package riêng `apps/socketio-demo` (cổng 3001, `socket.io` 4.8.4, chạy `.ts` bằng Node 24 type stripping): server có room, ack, validate bằng tay, `connectionStateRecovery`; CLI client; `raw-frames.ts` in frame thô qua WebSocket thuần và polling.
- 10 test trên server thật: framing, polling, room, type không validate, ack timeout, reconnect mất room, `disconnect()` không reconnect, lệnh offline gửi muộn, recovery ngắn/dài.
- Doc `fintech/11-production-considerations.md` (phần Lesson 13): bảng so sánh với Lesson 01–06, số đo byte/frame và bundle.
- Test: shared 44, api 105, web 152, socketio-demo 10. Typecheck, lint, prettier pass. Chạy tay: lệnh đặt khi offline tới server muộn 6998 ms.

**Quyết định quan trọng**

- CLI + test, không có trang web; có `connectionStateRecovery`; viết vào doc 11 (user đồng ý mặc định).
- Demo không import `@fintech/shared` và không đụng app chính.
- Tick có counter `n` riêng để thấy được event mất (Socket.IO không có seq cho app).

**Câu hỏi của user trong buổi học**

- (không có câu hỏi về kiến thức; user hỏi còn bao nhiêu lesson: còn Lesson 14)

**Chưa làm / để sau**

- Chặn lệnh offline (kiểm `connected` / server từ chối lệnh cũ), seq + resync trên Socket.IO, thử nhiều server không có sticky session: bài tập 3, 4, 6 trong doc 11.
- Scaling (sticky session, adapter, pub/sub): Lesson 14.

### 2026-12-02 — Lesson 12

**Đã làm**

- Bảng `transactions` (fill), ghi trong cùng DB transaction với order fill. Stream `transactions` + `TRANSACTION_CREATED`.
- `GET /api/transactions?limit&cursor&mode` → `{ data, nextCursor, hasMore, seq }`: keyset `(createdAt, id)`, `LIMIT n+1`, cursor base64url có validate (400). Có `mode=offset` chỉ để demo lỗi.
- `pnpm db:seed`: khoảng 5 000 giao dịch quá khứ, có dòng trùng ms.
- Web: `mergeNewestFirst`, `TransactionSync` (head / loadMore / live / gap / hole / mode), widget SDUI `transaction-history` (virtualized, infinite scroll, scroll anchoring, nút cursor/offset).
- Test: shared 44 (+12), api 105 (+31, gồm 9 test pagination trên Postgres), web 152 (+19). Typecheck, lint, build pass. Smoke: đi hết 5 108 dòng không trùng trong lúc vẫn ghi. Widget **chưa** được xem trong trình duyệt thật.

**Quyết định quan trọng**

- Có `mode=offset` + toggle UI để thấy lỗi trùng dòng. Seed chạy tay. Có virtualization (user chọn).
- Head page merge, không replace (giữ các trang đã cuộn). Hole (head page không nối với danh sách) thì reset.
- Infinite scroll theo index dòng cuối của virtualizer, không dùng IntersectionObserver.
- `Timestamptz(3)` để cursor giữ nguyên độ chính xác qua JS. Cursor opaque nhưng validate chặt.
- Response có thêm `seq`, để biết live event nào đã nằm trong trang.

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- Lấp hole bằng cách tải phần ở giữa thay vì reset (bài tập 6 doc 10).
- Filter theo symbol, `prevCursor`, cursor có ký HMAC (bài tập 4, 5, 8).
- Query `OR` của Prisma chưa được kiểm bằng `EXPLAIN` (bài tập 3).
- Seed sau khi đã có dữ liệu live thì seq không theo thời gian (vô hại, ghi trong lesson doc).

### 2026-12-02 — Lesson 11

**Đã làm**

- `apps/web/src/chart/`: `CandleSeries` (nến 1s, 3600/symbol, `version`, resample có cache), `chart-scale` (toán pixel, zoom, pan), `drawChart` (Canvas 2D), `startRenderLoop` (rAF + dirty flag).
- `ChartWidget` kiểu TradingView thay `ChartPlaceholder`:
  - filter: symbol, timeframe 1s/5s/15s/1m/5m, Candles/Line;
  - hiển thị: volume, trục giá có last price, crosshair, legend OHLC %;
  - thao tác: zoom bằng wheel, kéo để pan, nút Go live, chấm LIVE bằng CSS.
- `runtime.ts`: `TRADE_CREATED` vào series ngay (giờ server), trước batcher. `chart-store` (toggle debug), metrics `chart`, `ChartDebugPanel`.
- Test: shared 32, api 74, web 133 (+26). Typecheck, lint, build pass. Chart **chưa** được xem trong trình duyệt thật (phiên không có công cụ trình duyệt).

**Quyết định quan trọng**

- Nến 1s, 3600 nến, symbol mặc định từ layout, có toggle skip-clean / heavy-draw (user đồng ý). User yêu cầu chart gần giống TradingView và có filter.
- Mọi timeframe resample từ nến 1s ở client. Không có REST lịch sử nến (để bài tập).
- Nến lấy trade trước batcher, bucket theo timestamp server.
- Series mutable + `version`, không Zustand. Chuột/zoom chỉ ghi ref. React chỉ render khi đổi filter.
- Không thêm dependency (loại lightweight-charts: mục tiêu là hiểu cách vẽ).

**Câu hỏi của user trong buổi học**

- Chart làm bằng tool / thư viện gì? (trả lời trong doc 09: không thư viện, Canvas 2D + rAF tự viết; so với lightweight-charts)

**Chưa làm / để sau**

- Không có lịch sử nến khi mở trang: khung 5m chỉ có dữ liệu từ lúc mở. Endpoint `/api/market/candles` là bài tập 6 doc 09.
- Trade bị mất khi rơi vào nhánh REST snapshot (snapshot không chứa trade) để lại lỗ trong nến.
- `base.shift()` O(n) mỗi giây. Ring buffer là bài tập 7.
- Hover vẽ lại cả nến. Tách canvas crosshair là bài tập 4.

### 2026-12-02 — Lesson 10

**Đã làm**

- Thêm `@tanstack/react-virtual` 3.14. Store riêng `trade-tape-store` (10 000 trade, tái dùng object).
- `TradeTape` với checkbox virtualized / memo rows, `TradeRow` + `MemoTradeRow`, `ProfiledSection` (`<Profiler>`) cho MarketTable / OrdersPanel / TradeTape, bảng **Render time**.
- Runtime: flush ghi thêm vào tape. Batcher nhận `maxTradesPerSymbol: TAPE_LIMIT`.
- Test: shared 32, api 74, web 107 (+6). Typecheck, lint, build pass. **Chưa** đo trong trình duyệt thật: bảng số đo trong doc 08 để trống (bài tập 6).

**Quyết định quan trọng**

- User chọn `@tanstack/react-virtual` thay vì tự viết. Tape 10 000. Profiler chỉ ở dev.
- Một khối `translateY` chứa các dòng + key theo `tradeId`: prop duy nhất của dòng là `trade`, nên `memo` có tác dụng.
- Giới hạn trade của batcher từ 20/symbol lên `TAPE_LIMIT` (tape không được thiếu trade khi throttle).
- Tắt rule `react-hooks/incompatible-library` đúng một dòng (rule dành cho React Compiler, repo không dùng).

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- Chưa có test render React (jsdom + testing-library). Virtualization và memo kiểm bằng quan sát.
- Tape trôi khi user đang cuộn mà trade mới đổ vào (bài tập 9 trong doc 08).
- `marketActions.applyPrice` / `applyTrade` / `applyBook` vẫn chỉ dùng trong test.

### 2026-12-02 — Lesson 09

**Đã làm**

- Web: `flush-scheduler.ts` (immediate / frame / 100ms / 500ms), `MarketBatcher` (coalesce quote/book, batch trade, có giới hạn), `fps-meter.ts`, `applyBatch` (một `setState` mỗi lô), metrics bốn tần số (`perSec` / `totals`), `flushMode` trong connection store.
- `runtime.ts`: market event qua batcher, `flushNow()` trước REST snapshot, `realtime.setFlushMode`.
- UI: mục "Pipeline: four frequencies" (`FlushModeSelector`, `FrequencyPanel`).
- Test: shared 32, api 74, web 101 (+18). Typecheck, lint, build pass. Đã chứng minh test snapshot bắt lỗi (bỏ `flushNow` thì fail). Bảng bốn tần số **chưa** được xem trong trình duyệt thật.

**Quyết định quan trọng**

- Mặc định flush theo rAF. Giữ `immediate` để so sánh. Trade tối đa 20/symbol mỗi lô (user đồng ý cả ba mặc định).
- Coalesce trạng thái (quote, book), batch sự kiện (trade). Gộp nằm sau StreamSync.
- Flush lô trước khi áp snapshot, không bỏ lô (snapshot không chứa trade).
- Throttle, không debounce. Chỉ market data qua batcher.

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- `marketActions.applyPrice` / `applyTrade` / `applyBook` giờ chỉ còn dùng trong test. Giữ lại vì là API store đơn giản. Có thể xoá ở Lesson 10.
- `memo`, đo chi phí mỗi render, virtualization (Lesson 10). Chart rAF (Lesson 11).
- DebugLog vẫn ghi từng dòng (tần số thấp, chưa cần throttle).

### 2026-12-02 — Lesson 08

**Đã làm**

- Shared: `rest/layout.ts`, gồm `WidgetSchema` (props strict, có giới hạn), `LayoutDocumentSchema`, `parseWidget` / `parseLayout` (validate từng widget).
- Api: `LayoutModule`, `GET /api/layout?variant=default|compact|broken`, layout là hằng số TS.
- Web: `features/sdui/` (registry, `DynamicDashboard`, `FallbackWidget`, `WidgetErrorBoundary`, 4 widget), `getUnknownJson`, `fetchLayout`, `recentTrades` trong market store.
- Test: shared 32 (+7), api 74 (+5), web 83 (+1). Typecheck, lint, build pass. Smoke API qua proxy pass. Dashboard **chưa** được xem trong trình duyệt thật.

**Quyết định quan trọng**

- `recentTrades` (20 trade/symbol) cho `trade-table`, chart là placeholder, layout là hằng số TS (user đồng ý cả ba mặc định).
- Validate từng widget: widget sai thì fallback ô đó. Envelope sai hoặc lỗi mạng thì dùng built-in layout.
- Props `z.strictObject` (khác event lenient): key lạ như `html` / `onClick` thì từ chối, hiện fallback.
- Registry là mapped type, thiếu component là lỗi compile. Error boundary viết tay, không thêm dependency.
- Layout qua REST. Dữ liệu trong widget vẫn từ store WS.

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- Chart thật (Lesson 11). `TradeTable` render lại theo mỗi trade (Lesson 09 batching).
- Đẩy layout mới qua WS (`LAYOUT_CHANGED`), `minClientVersion`, layout trong DB/CMS: để bài tập trong doc 06.
- Chưa có test render React (vẫn chưa có jsdom/testing-library). Registry được kiểm bằng typecheck, fallback được kiểm ở mức parser.

### 2026-12-02 — Lesson 07

**Đã làm**

- Thêm `zustand` 5.1. Store Zustand: `market-store`, `orders-store`, `connection-store` (actions là hàm thường, selector hooks).
- Store tự viết `external-store.ts` + `useExternalStore` (uSES). `metrics-store`: đếm bằng biến thường, publish snapshot mỗi 250 ms, `useRenderCount`.
- `realtime/runtime.ts`: pipeline ngoài React (`startRealtime` / `dispose`, object `realtime`). Xoá `useConnection.ts` (17 `useState`).
- UI tách thành component nhỏ, mỗi cái một selector. `MarketRow` theo symbol. Bảng **Renders** mới.
- Test: shared 25, api 69, web 82 (+18). Typecheck, lint, build pass. Dev server lên (web 200, snapshot API trả dữ liệu). Bảng Renders chưa được xem trong trình duyệt thật.

**Quyết định quan trọng**

- Zustand cho domain state, store tự viết cho metrics (user đồng ý).
- Thêm bộ đếm render ngay lesson này (user đồng ý). Đếm lúc commit, không notify.
- Pipeline là module state, React chỉ start/stop. Start lần hai dispose lần một (StrictMode).
- Update immutable từng dòng: dòng khác giữ tham chiếu, nên selective subscription chạy được.
- Chưa batching: mỗi frame vẫn là một lần ghi store (Lesson 09).

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- Batching / coalescing trước khi ghi store (Lesson 09). Ở 1000 msg/s dòng giá vẫn có thể render theo từng frame.
- `memo`, đo FPS, virtualization (Lesson 10).
- Chưa có test render React (cần jsdom + testing-library, chưa thêm dependency). Selective subscription được test ở mức store (tham chiếu + selector).

### 2026-12-01 — Lesson 06

**Đã làm**

- Docker Compose Postgres 17 (cổng 5433, DB `fintech` + `fintech_test`). Prisma 7.10.1 với adapter `pg`, model `Order` + `OrderEvent`, migration `init_orders`.
- Api:
  - `OrdersService`: ghi tuần tự, transaction, publish sau COMMIT, snapshot REPEATABLE READ;
  - `OrderSimulator`, `OrderEventPublisher` (stream `orders`), `GET /api/orders`, `GET /api/market/snapshot`;
  - RESYNC hết buffer trả `REPLAY_UNAVAILABLE`.
- Web: `StreamSync` có `SYNCING` + REST snapshot; `OrderSync` mới; `OrdersTable`; client REST có validate.
- Test: shared 25, api 69 (8 test trên Postgres thật), web 64. Smoke: snapshot orders seq 276, rồi WS gửi 277..281 liên tục.

**Quyết định quan trọng**

- Order thật trong DB, tạo bởi simulator (user chọn A).
- seq của orders = `order_events.seq`, cùng transaction với order (user chọn A). Seq bền qua restart.
- User yêu cầu dựng Docker và DB sẵn. Test DB skip khi không có `TEST_DATABASE_URL`, báo lỗi khi có URL mà DB tắt.
- Subscribe trước, fetch sau, buffer ở giữa. Snapshot thay thế, không merge. Chỉ response của request mới nhất được áp.
- Orders không replay: mỗi WELCOME và mỗi gap đều lấy snapshot. Market vẫn replay trước, snapshot sau.
- `ORDER_UPDATED` là full-state, có `version`.
- Xoá `MARKET_SNAPSHOT` qua WS.

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- Endpoint replay cho orders (`/api/orders/events?afterSeq=`): để bài tập trong doc 05.
- Snapshot orders chỉ lấy 50 dòng mới nhất. Cursor pagination ở Lesson 12.
- Ghi tuần tự chỉ đúng với một process api.
- Chưa có transaction/portfolio (Lesson 12+). Vẫn `useState` cho mỗi event (Lesson 07).

### 2026-12-01 — Lesson 05

**Đã làm**

- Shared: envelope có `stream` (`control` | `market:<SYMBOL>`), command `RESYNC`, event `REPLAY_COMPLETE` / `MARKET_SNAPSHOT`, `WELCOME.epoch`.
- Api: `RingBuffer`, `MarketStream` (seq theo symbol, buffer 2000, last-value cache). Publisher đánh số + serialize một lần, `resync()` trả replay hoặc snapshot. `ClientConnection.send` chỉ nhận control event, thêm `sendFrame`.
- Web: `SequenceTracker`, `StreamSync` (LIVE/RECOVERING, pending, RESYNC, epoch), `FaultInjector` (Drop 5% / Delay 10% ≤ 500 ms). Panel có nút, bộ đếm, bảng stream.
- Test: shared 25, api 56, web 49. Smoke ở 1000 msg/s: ngắt 1 s → replay 1023..1425; ngắt 9 s → snapshot seq 4736.

**Quyết định quan trọng**

- seq theo stream: control theo connection, market toàn cục theo symbol. Replay được qua các socket (user chọn).
- Fault injection ở client, chỉ đụng frame market (user chọn).
- Buffer 2000 frame / symbol ≈ 6 s ở 1000 msg/s (user chọn).
- Replay trả `null` thay vì replay thiếu. Snapshot cũ (requestId lạ) không bao giờ được áp dụng.
- Epoch trong WELCOME: server restart thì client reset seq.
- Snapshot tạm qua WS. Lesson 06 chuyển sang REST.

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- REST snapshot + Postgres (Lesson 06). Lịch sử trade bị mất khi rơi vào nhánh snapshot (Lesson 12).
- Replay 2000 frame áp dụng từng frame một, có thể làm UI giật (Lesson 09 batching).
- Seq cho order/transaction event (Lesson 06+).

### 2026-12-01 — Lesson 04

**Đã làm**

- Shared: command `PING`, `DEBUG_DROP_CONNECTION`; event `PONG`.
- Api: `ClientConnection.heartbeat()` / `terminate()`, gateway ping mỗi 10 s (`SERVER_HEARTBEAT_MS`), `CommandHandler` xử lý PING và DEBUG_DROP_CONNECTION.
- Web: `backoff.ts` (full jitter), `ConnectionManager` (state machine DISCONNECTED / CONNECTING / CONNECTED / RECONNECTING / RESYNCING, heartbeat, resync, `dispose()`), `WsClient.close()` báo `closed` ngay, panel có Reconnect / Simulate Network Failure / Freeze + nhãn stale.
- Test: shared 23, api 41, web 25. Smoke qua Vite proxy: PONG RTT 2 ms, drop → 1006.

**Quyết định quan trọng**

- `ConnectionManager` tách khỏi `WsClient`: transport khác chính sách retry.
- Full jitter, base 500 ms, cap 30 s, PING 5 s, pongTimeout 3 s (user giữ mặc định).
- Hai tầng heartbeat: client PING tầng app (browser không gửi được ping frame), server ws ping native để dọn client chết.
- Reset backoff khi PONG đầu tiên về, không reset khi `open` (chống crash-loop).
- RESYNCING chỉ gửi lại SUBSCRIBE. Replay theo seq ở Lesson 05.
- Thêm nút Freeze (user đồng ý) để thấy heartbeat bắt half-open.

**Câu hỏi của user trong buổi học**

- (không có)

**Chưa làm / để sau**

- Không retry theo close code (vd 1008 / 4401), không dừng retry khi `navigator.onLine === false`: để bài tập trong doc 03.
- Không giới hạn số lần retry.
- Memory-graph MCP không kết nối được (timeout). Entity Lesson-04 được ghi tay vào `.memory/memory-graph.jsonl`, theo cùng format.

### 2026-12-01 — Lesson 03

**Đã làm**

- `apps/api/src/market/`: interface `MarketDataProvider` + token `MARKET_DATA_PROVIDER`, `MockMarketDataProvider` (random walk bằng integer tick, bid/ask/spread, trade, order book top 10), `price-math.ts` (`formatTicks`), `random.ts` (mulberry32 có seed), `MarketModule`.
- `realtime/market-event-publisher.ts` nối provider với subscriber. Đã xoá `StubMarketFeed`.
- Protocol: `ORDER_BOOK_UPDATE`, `SIMULATOR_STATUS`, command `SET_RATE`, `MARKET_RATES`.
- Web: nút chọn rate (1/10/100/500/1000), `msg/s` đo thật, `OrderBookTable`.
- Test: shared 21, api 36 (gồm test timer trễ, test stall, `SET_RATE` broadcast), web 9. Smoke test WS thật: 10 / 98.5 / 1007 msg/s.

**Quyết định quan trọng**

- User chọn `SET_RATE` qua WS, không qua REST. Rate là global, broadcast `SIMULATOR_STATUS`, `requestId` chỉ có trong bản gửi cho người gửi.
- Timer cố định ~50 ms + budget theo thời gian **thật** (`performance.now`), giới hạn 1 s. Không dùng `setInterval(1000/rate)`.
- Giá là integer tick trong engine. Chỉ chuyển sang decimal string ở edge.
- Order book gửi snapshot (idempotent). Diff + resync để Lesson 05/06.
- `useFactory` + token, vì constructor nhận options (seed, clock) và interface biến mất lúc runtime.

**Pitfall gặp trong buổi**

- Bản đầu cộng `rate × 50 ms` mỗi tick: rate 1000 chỉ đo được 850 msg/s trên Windows (timer trễ). Đã sửa và có test giữ lỗi này không quay lại.

**Ngoài lesson (user yêu cầu)**

- Tách docs: `docs/lessons/` (một file mỗi lesson, số khớp số lesson) và `docs/fintech/` (kiến thức theo chủ đề, giữ số 01–11). Rule `docs.md`, skill `lesson-start` / `lesson-finish`, `CLAUDE.md`, `README.md` đã cập nhật theo.

**Chưa làm / để sau**

- Web vẫn `setState` cho từng message. Ở 1000 msg/s UI giật, có chủ ý (Lesson 07/09).
- `subscribersOf` tạo mảng mới cho mỗi event. Index `symbol → Set` khi cần (Lesson 09).
- Order/transaction events (Lesson 06).

### 2026-12-01 — Lesson 02

**Đã làm**

- `packages/shared/src/protocol/`: zod schema cho envelope `{ type, seq, timestamp, payload }`, `ServerEvent` (8 type) và `ClientCommand` (SUBSCRIBE / UNSUBSCRIBE / ECHO), `parseServerEvent` / `parseClientCommand` trả `ParseResult`, `assertNever`.
- Api: `createWsAdapter` (mọi frame → `RAW_FRAME`), gateway chỉ làm boundary, `CommandHandler`, `ClientConnection` (envelope + seq), `ConnectionRegistry`, `StubMarketFeed` tạm (1 tick/s).
- Web: `WsClient.onEvent` / `onInvalidFrame` / `send(ClientCommand)`, `useConnection` dùng switch exhaustive, panel có bảng market + 3 nút gửi frame xấu.
- Test: shared 19, api 10 (9 test WebSocket thật, mọi frame server gửi đều qua parser dùng chung), web 9.
- Ngoài lesson (user yêu cầu): husky + lint-staged. `pre-commit` chạy prettier cho file đã stage, rồi `graphify update .` (graphify lỗi thì chặn commit).

**Quyết định quan trọng**

- zod 4 (user chọn) thay cho type guard viết tay: type = `z.infer`, một nguồn sự thật.
- Tự dispatch command: Nest `WsAdapter` giữ transport (maxPayload, backpressure), app giữ protocol (validate, ERROR, switch exhaustive).
- `seq` theo từng connection, chỉ gán trong `ClientConnection.send`. Lesson 05 xem lại.
- Event server → client dùng `z.object` (lenient) để giữ tương thích về sau.
- Pre-commit **không** `git add graphify-out/`, vì thư mục bị git-ignore: `git add` sẽ exit 1 và chặn mọi commit.
- Husky đặt `core.hooksPath`, nên các hook graphify cũ trong `.git/hooks` (post-commit/checkout/merge/rewrite) không chạy nữa. Graph được cập nhật ở pre-commit.

**Câu hỏi của user trong buổi học**

- Validation dùng gì? → zod (xem "Q: Vì sao dùng zod?" trong doc 02).
- App fintech lớn route message thế nào? → protocol riêng, validate ở edge, route tường minh (xem "Q: App fintech lớn route message thế nào?" trong doc 02).

**Chưa làm / để sau**

- Mock engine thật + rate control (Lesson 03) thay `StubMarketFeed`.
- Seq theo stream + replay (Lesson 05). Store thay `useState` (Lesson 07).
- Graph không tự rebuild khi checkout/merge nữa. Có thể thêm `.husky/post-checkout` / `post-merge` nếu cần.

### 2026-11-30 — Setup + Lesson 01

**Đã làm**

- Setup: pnpm monorepo (`apps/api` NestJS 12, `apps/web` Vite 8 + React 19, `packages/shared`), ESLint, Prettier, Vitest, `GET /api/health`.
- Lesson 01: `RealtimeGateway` (welcome, echo, server-time push 1 s), `WsClient` (wrapper quanh native WebSocket), `useConnection`, `ConnectionPanel`, Vite proxy `/ws`.
- Test: api 5 test (có 4 test tích hợp WebSocket thật), web 9 test cho `WsClient`.

**Quyết định quan trọng**

- Vitest cho cả api (Nest 12 chỉ có ESM, Jest khó chạy) và `unplugin-swc` để có decorator metadata.
- TypeScript `~6.0` vì typescript-eslint chưa hỗ trợ TS 7.
- Api chạy ở cổng 4000 vì cổng 3000 đang bị app khác trên máy chiếm.
- Lesson 01 tạm dùng format `{ event, data }` theo `WsAdapter` của Nest. Lesson 02 sẽ thay.
- `useState` cho từng message là nợ kỹ thuật có chủ ý, trả ở Lesson 07.

**Câu hỏi / cần ôn lại**

- Polling tốn ở đâu? Xem mục "Polling tốn ở đâu?" trong doc 01.

**Chưa làm / để sau**

- Reconnect (Lesson 04), seq (Lesson 05), store (Lesson 07).
- Memory-graph MCP: cần restart Claude Code để nạp. Chưa ghi entity nào.

## Ôn lại nhanh trước buổi sau

1. Vẽ lại ba tầng test (unit / component / integration) và nói mỗi tầng giả cái gì, không giả cái gì.
2. Đọc `apps/web/src/realtime/convergence.test.ts`: vì sao phải gửi thêm một frame sạch sau khi tắt lỗi (tail loss), và vì sao có `sleep(600)` ở đó.
3. Tự làm hỏng `StreamSync` (cho duplicate đi qua), chạy convergence test, rồi đọc thông báo lỗi.
