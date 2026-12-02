# Lesson 09 — High-frequency: batching / coalescing / throttling

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/07-websocket-performance](../fintech/07-websocket-performance.md) (các mục "Lesson 09")

## Mục tiêu

Tách tần số ghi store khỏi tần số mạng. Market frame đi qua một lô: quote/book chỉ giữ bản mới nhất, trade giữ đủ và đúng thứ tự. Lô được ghi vào store một lần mỗi animation frame (hoặc theo throttle). Bốn tần số hiện trên debug panel.

## Đã làm

- `apps/web/src/realtime/flush-scheduler.ts`: `FLUSH_MODES` (`immediate` / `frame` / `100ms` / `500ms`), `createSchedule`, `FrameApi` + `browserFrameApi` (rAF, fallback timer 16 ms).
- `apps/web/src/realtime/market-batcher.ts`: `MarketBatcher` (`add` trả `queued` / `coalesced` / `trimmed`, `flushNow`, `setSchedule`, `dispose`). Lô có giới hạn.
- `apps/web/src/realtime/fps-meter.ts`: vòng rAF đếm frame.
- `store/market-store.ts`: `applyBatch` (một `setState` cho cả lô). `store/metrics-store.ts`: `perSec` và `totals` (network, processed, coalesced, trimmed, stateUpdates, renders, fps). `store/connection-store.ts`: `flushMode`.
- `realtime/runtime.ts`: market event qua batcher, `flushNow()` trước REST snapshot, `realtime.setFlushMode`, dispose dừng vòng FPS và huỷ flush.
- UI: `FlushModeSelector`, `FrequencyPanel` trong `ConnectionPanel` (mục "Pipeline: four frequencies").
- `realtime/testing/fake-frames.ts`: rAF chạy bằng tay cho test.

## Quyết định

- Mặc định `frame` (rAF), không phải interval 50 ms (bạn đồng ý). Khớp nhịp vẽ. Tab ẩn thì dừng, và lô có giới hạn nên bộ nhớ không tăng.
- Giữ chế độ `immediate` để so sánh trên UI (bạn đồng ý).
- Trade: batch, không coalesce. Tối đa 20/symbol mỗi lô, bỏ cái cũ nhất, đếm `trimmed` (bạn đồng ý).
- Chỉ market data qua batcher. Orders và control hiếm, ghi thẳng.
- Gộp nằm **sau** StreamSync: seq check thấy mọi frame.
- Snapshot: flush lô trước, không bỏ lô (lô có trade thật mà snapshot không có).
- Batcher là class TS thường, không biết store: callback flush quyết định ghi vào đâu. Test không cần React.
- Throttle (lên lịch một lần sau N ms), không debounce.

## Pitfall

- Bản đầu giữ một mảng thứ tự trade riêng, và mảng này vẫn giữ trade đã bị cắt. Lúc tab ẩn (rAF dừng), mảng phình không giới hạn. Sửa: một mảng trade duy nhất + đếm theo symbol. Có test `stays bounded while no frame runs`.
- Helper test `fakeFrames` ban đầu export từ một file `.test.ts`. Import nó sẽ chạy luôn các test của file đó. Đã chuyển sang `realtime/testing/fake-frames.ts`.
- Áp snapshot khi lô cũ còn chờ: đã chứng minh bằng test. Bỏ `flushNow()` thì test fail với `expected '11.00' to be '20.00'`.

## Test

- web 101 (+18):
  - `flush-scheduler.test.ts` (3): immediate = null, frame chạy ở frame sau và huỷ được, throttle 500 ms;
  - `market-batcher.test.ts` (10): 4 giá BTC còn 1, mỗi symbol một entry, trade giữ thứ tự, cắt trade cũ nhất, có giới hạn khi không có frame, một flush mỗi lô, immediate, `flushNow`, `setSchedule`, `dispose`;
  - `market-store.test.ts` (+1): `applyBatch` báo một lần, dòng không đổi giữ tham chiếu, thứ tự `recentTrades`;
  - `metrics-store.test.ts` (+1): bốn tần số theo giây;
  - `runtime.test.ts` (+3): 50 frame → một lần ghi store, snapshot không bị lô cũ ghi đè, `setFlushMode('immediate')`.
- shared 32, api 74: không đổi. Typecheck, lint, `vite build` pass.

## Quan sát

`pnpm db:up` → `pnpm dev` → http://localhost:5173

1. Tick cả 3 symbol, chọn **1000 msg/s**. Mục **Pipeline: four frequencies**:
   - Network ≈ Processed ≈ 1000/s;
   - Coalesced phần lớn số đó;
   - State updates ≤ ~60/s; FPS ~60.
2. Bấm **immediate (no batching)**: State updates ≈ Processed, Renders/s tăng mạnh, FPS có thể giảm. Bấm lại **per frame**: số tụt về.
3. **throttle 500 ms**: State updates = 2/s, giá trên bảng Market nhảy cóc.
4. Chuyển tab 10 s rồi quay lại: lúc ẩn FPS = 0 và không có state update. Quay lại thì giá đúng ngay.
5. Bảng **Renders**: `MarketRow:BTCUSDT` renders/s ≤ State updates/s.

## Câu hỏi trong buổi

(không có)
