# Lesson 11 — requestAnimationFrame + chart Canvas kiểu TradingView

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/09-request-animation-frame](../fintech/09-request-animation-frame.md)

## Mục tiêu

Vẽ chart nến bằng Canvas + vòng `requestAnimationFrame` riêng, đọc dữ liệu ngoài React. Thấy được frame budget, dirty flag, và khác biệt giữa tần số dữ liệu và tần số vẽ. Chart gần giống TradingView và có bộ lọc.

## Đã làm

- `apps/web/src/chart/`:
  - `timeframes.ts`: 1s / 5s / 15s / 1m / 5m;
  - `candle-series.ts`: nến 1s mỗi symbol (tối đa 3600 = 1 giờ), `version`, resample có cache;
  - `chart-scale.ts`: toán pixel, zoom, pan;
  - `draw-chart.ts`: lưới, trục giá/giờ, volume, nến hoặc line, last price, crosshair, legend OHLC %;
  - `render-loop.ts`: rAF + dirty check + đo ms + `stop()`.
- `ChartWidget.tsx` thay `ChartPlaceholder.tsx` (đã xoá). Toolbar: symbol, timeframe, Candles/Line, LIVE / Go live. Wheel để zoom, kéo để pan, double-click để reset.
- `runtime.ts`: `TRADE_CREATED` → `candleSeries.addTrade` với timestamp server, trước batcher.
- `chart-store.ts` (toggle debug), `metrics-store.ts` (`chart`: draws, skipped, avg/max ms), `ChartDebugPanel.tsx` trong ConnectionPanel.
- `index.css`: chart chiếm cả hàng, canvas 380 px, chấm LIVE bằng CSS `@keyframes`.

## Quyết định

- Nến dài 1s, giữ 3600 nến; chart mặc định dùng symbol từ props layout; có hai toggle debug (bạn đồng ý).
- Theo yêu cầu "giống TradingView + filter": bộ lọc timeframe, symbol, kiểu chart, cùng crosshair, legend, zoom và pan.
- Mọi timeframe được **resample** từ nến 1s phía client, nên đổi khung không cần gọi server. Đổi lại, khung 5m chỉ có lịch sử từ lúc mở trang.
- Nến lấy trade **trước** batcher: cần mọi trade cho H/L/V, và không phụ thuộc flush mode.
- Bucket theo `event.timestamp` của server, không theo giờ client (trade replay rơi đúng giây).
- Series mutable + `version`, không phải Zustand: không ai subscribe, và tránh 1000 mảng mới mỗi giây. Toggle debug là Zustand, vì checkbox cần render.
- Chuột, wheel và kéo chỉ ghi vào ref. `setState` chỉ khi đổi filter hoặc khi trạng thái "follow live" lật.
- Đổi filter trong click handler (ghi ref + setState cùng lúc), không trong `useEffect`.
- Không thêm dependency: Canvas 2D, rAF, ResizeObserver đều có sẵn. Đã loại lightweight-charts (TradingView) vì mục tiêu là hiểu cách vẽ.

## Pitfall

- `noUncheckedIndexedAccess` làm `candles[i]` có kiểu `Candle | undefined`. Đã thêm guard trong các vòng lặp vẽ.
- Bản đầu giữ `followingRef` trong closure của effect: nút "Go live" không cập nhật được nó. Đã chuyển thành `useRef` của component.
- React `onWheel` là passive, nên phải `addEventListener('wheel', …, { passive: false })` để chặn trang cuộn.

## Test

- web 133 (+26):
  - `candle-series.test.ts` (6): OHLCV mỗi giây, version theo symbol, trade trễ không sửa close nến đã đóng, giới hạn + NaN, resample, cache;
  - `chart-scale.test.ts` (10): index↔x, visibleRange, cuộn lùi, đệm giá đi ngang, giá↔y, nice ticks, zoom giữ follow, zoom giữ nến dưới con trỏ, pan có chặn;
  - `render-loop.test.ts` (5): chỉ vẽ khi bẩn, 1000 thay đổi = 1 lần vẽ, tắt skip = vẽ mỗi frame, đo ms, `stop()` huỷ frame;
  - `draw-chart.test.ts` (4, smoke với context giả): số `fill()` cố định, chỉ duyệt nến thấy được, không dữ liệu / line / crosshair không lỗi, định dạng giờ;
  - `runtime.test.ts` (+1): trade vào series ngay (không chờ frame), bucket theo giờ server.
- shared 32, api 74: không đổi. Typecheck, lint, build pass.
- Chưa xem chart trong trình duyệt thật trong buổi này (phiên không có công cụ trình duyệt). Dev server của bạn đang chạy và HMR đã nạp code mới.

## Quan sát

`pnpm db:up` → `pnpm dev` → http://localhost:5173. Tick BTCUSDT (và ETH/SOL nếu muốn đổi symbol).

1. Chart nằm trên cùng dashboard, chiếm cả hàng. Đặt rate 100: mỗi giây một nến mới. Trỏ chuột vào nến: legend đổi theo, crosshair có nhãn giá và giờ.
2. Bấm 5s / 1m: nến gộp lại ngay, không có request mạng (xem tab Network).
3. Lăn chuột để zoom. Kéo sang phải để xem nến cũ: chấm LIVE thành nút **Go live ⇥**. Double-click để về như cũ.
4. Mục **Chart render loop** ở rate 1: Draws/s khoảng 1, Skipped/s khoảng 59. Bỏ tick **skip clean frames**: Draws/s khoảng 60.
5. Bật **heavy draw**: Max draw ms > 16.7 (màu đỏ), FPS tụt.
6. Bảng **Renders**: `ChartWidget` không tăng khi trade đổ vào hay khi rê chuột. Chỉ tăng khi bấm filter.
7. Flush mode `throttle 500 ms`: bảng giá cập nhật chậm, chart vẫn nhận nến đều (series không qua batcher).

## Câu hỏi trong buổi

- Chart làm bằng tool / thư viện gì? → [fintech/09 Q](../fintech/09-request-animation-frame.md#q-chart-này-làm-bằng-tool-gì-thư-viện-gì-câu-hỏi-của-bạn-trong-buổi-học)
