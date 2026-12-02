# Lesson 14 — Production considerations + final review

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/11-production-considerations](../fintech/11-production-considerations.md) (phần Lesson 14: thuật ngữ "Vận hành và bảo mật", bốn lớp bảo vệ, slow consumer, liveness/readiness, auth ticket, scaling, review kiến trúc cuối)

## Mục tiêu

Biết server realtime đang làm gì (metrics), khi nào nó không làm được việc (readiness), và không để một client làm hỏng phần còn lại (Origin, rate limit, kích thước frame, client đọc chậm). Rồi nhìn lại toàn bộ kiến trúc và những gì còn thiếu cho production.

## Đã làm

- Shared: error code `RATE_LIMITED`; `ServerMetricsResponseSchema`, `ReadinessResponseSchema`.
- Api, bảo vệ ở biên:
  - `origin.ts` + `verifyClient` trong `ws-adapter.ts`: Origin lạ → HTTP 401 khi upgrade. Env `ALLOWED_ORIGINS`, mặc định `http://localhost:5173`, `http://127.0.0.1:5173`. Không có Origin (không phải trình duyệt) thì cho qua.
  - `maxPayload` 16 KB → frame to hơn bị `ws` đóng 1009.
  - `token-bucket.ts` (burst 40, 20 lệnh/s) chạy **trước** `parseClientCommand`. Hết token: `ERROR RATE_LIMITED` một lần, rồi bỏ im lặng; 100 lần liên tiếp → close 1008.
  - Slow consumer trong `ClientConnection.sendFrame`: `bufferedAmount` > 1 MB thì bỏ frame stream (control vẫn gửi); > 8 MB thì terminate.
- Api, observability: `observability/server-metrics.ts` (counter, rate/giây, event loop lag p50/p99/max, RSS/heap) + `GET /api/metrics`; `GET /api/health/ready` (`SELECT 1`, timeout 1 s, 503).
- Web: `ServerMetricsPanel` (poll 2 s), nút "Spam 60 / 200 commands".
- Doc: auth bằng ticket một lần và scaling nhiều server (chỉ thiết kế), review kiến trúc cuối, ví dụ format Prometheus. README có sơ đồ kiến trúc.

## Quyết định

- Auth WebSocket: chỉ viết thiết kế (ticket), không code. Metrics: JSON, không Prometheus. Slow consumer: bỏ ở 1 MB, cắt ở 8 MB. Scaling: chỉ doc. (Bạn đồng ý cả bốn mặc định.)
- Rate limit trước parse; một ERROR rồi im lặng, để kẻ spam không được nhân đôi traffic.
- Bỏ frame của client chậm thay vì buffer mãi hay làm chậm producer, vì seq (Lesson 05) cho client tự phát hiện và khôi phục.
- `verifyClient` đặt trong adapter (`GuardedWsAdapter`), không ở decorator `@WebSocketGateway`, để test truyền được allowlist riêng.
- `ClientConnection` báo qua interface `ConnectionObserver`, không phụ thuộc class `ServerMetrics`.
- Không thêm dependency: `monitorEventLoopDelay` có sẵn trong Node.
- Migrate app chính sang Socket.IO: bạn sẽ làm trong một PR riêng sau Lesson 14.

## Pitfall

- `IntervalHistogram` không được export từ `node:perf_hooks` trong types hiện tại → dùng `ReturnType<typeof monitorEventLoopDelay>`.
- Event loop lag trên Windows là ~15 ms dù server rảnh (độ phân giải timer của Windows). So với baseline của máy, không so với con số Linux.
- Client ngừng đọc thì cũng ngừng trả pong, nên heartbeat (Lesson 04) thường cắt nó trước khi chạm 8 MB.

## Test

- api 124 (+19):
  - `token-bucket.spec.ts` 3 (burst, refill 50 ms, không vượt capacity);
  - `origin.spec.ts` 4 (so khớp chính xác, `app.example.evil.com` bị từ chối);
  - `client-connection.spec.ts` +5 (slow consumer bỏ/cắt, rate limit verdict, streak reset);
  - `security.spec.ts` 5 trên app Nest thật (Origin 401, flood → đúng một RATE_LIMITED rồi 1008, frame 20 KB → 1009, metrics);
  - `readiness.controller.spec.ts` 2 (DB thật khi có `TEST_DATABASE_URL`; DB không tới được → 503 trong < 2 s).
- `security.spec.ts` chạy 3 lần liên tiếp: 5/5 cả ba.
- Chạy tay trên api build thật (cổng 4000): `/api/health/ready` → 200 `database: ok`; Origin `https://evil.example` → `HTTP 401`, `originRejected: 1`; client ngừng đọc ở 1000 msg/s → `slowDropped: 497`, rồi heartbeat cắt.

## Quan sát

1. `pnpm db:up`, `pnpm dev`, mở http://localhost:5173.
2. Panel WebSocket → bảng "Server (Lesson 14)": connections, frames out/s, KB out/s, event loop lag, memory. Đổi rate 1 → 1000 và xem frames out/s đổi theo.
3. Bấm "Spam 60 commands": log có một `ERROR RATE_LIMITED`, socket còn sống. "Spam 200 commands": thêm close 1008, rồi reconnect; bảng Server tăng "Rate limited" và "closes".
4. Từ một trang khác origin (ví dụ DevTools console trên `https://example.com`): `new WebSocket('ws://localhost:4000/ws')` báo lỗi, "Origin rejected" tăng.
5. `docker compose stop`: http://localhost:4000/api/health/ready → 503 `not_ready`, còn `/api/health` vẫn 200.

## Câu hỏi trong buổi

- (không có câu hỏi về kiến thức; bạn yêu cầu đổi app sang Socket.IO → để PR riêng sau Lesson 14)
