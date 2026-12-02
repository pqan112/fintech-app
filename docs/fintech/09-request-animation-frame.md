# requestAnimationFrame + chart giao dịch

> Lesson 11: chart Canvas kiểu TradingView, vẽ bằng vòng `requestAnimationFrame` riêng, đọc dữ liệu ngoài React.
>
> Code: `apps/web/src/chart/` (`candle-series.ts`, `timeframes.ts`, `chart-scale.ts`, `draw-chart.ts`, `render-loop.ts`), `apps/web/src/features/sdui/widgets/ChartWidget.tsx`, `apps/web/src/features/connection/ChartDebugPanel.tsx`, `apps/web/src/store/chart-store.ts`, `apps/web/src/realtime/runtime.ts` (case `TRADE_CREATED`).
>
> Bản tóm tắt theo lesson: [lesson-11-raf-chart](../lessons/lesson-11-raf-chart.md).

## Thuật ngữ (đọc trước)

Batching, coalescing, throttle, frame, FPS, bốn tần số: xem [07-websocket-performance](07-websocket-performance.md). External store, selector, `useSyncExternalStore`: xem [08-react-external-store](08-react-external-store.md).

### Trình duyệt vẽ màn hình

- **Refresh rate (tần số làm tươi)**: số lần màn hình vẽ lại mỗi giây. Màn thường là 60 Hz, màn gaming là 120/144 Hz.
- **Frame (khung hình)**: một lần trình duyệt vẽ lại trang. Ở 60 Hz là một frame mỗi 16.7 ms.
- **Frame budget (ngân sách khung hình)**: thời gian có trong một frame, 1000 / 60 ≈ **16.7 ms**. JS, tính style, layout và paint đều phải nằm trong đó. Giống một ca làm 16.7 phút: làm quá giờ thì ca sau bị lùi, mắt người thấy "giật" (jank).
- **Jank / dropped frame**: frame bị trễ hoặc bị bỏ, vì main thread còn bận. Ví dụ: một lần vẽ mất 20 ms thì không bao giờ đạt 60 fps.
- **Main thread**: luồng duy nhất chạy JS, React, layout và paint của trang. JS chạy lâu thì mọi thứ khác phải chờ.
- **Compositor**: phần của trình duyệt ghép các lớp đã vẽ thành ảnh cuối. Animation chỉ đổi `transform` / `opacity` thường chạy được ở đây, không cần main thread.
- **`requestAnimationFrame` (rAF)**: "gọi hàm này **một lần**, ngay trước frame kế tiếp". Muốn chạy mỗi frame thì trong callback phải gọi rAF lại. Tab bị ẩn thì rAF dừng.
- **`cancelAnimationFrame`**: huỷ một callback rAF đã hẹn. Dùng khi unmount.
- **Busy wait (chờ bận)**: vòng `while` chạy đến khi hết giờ. Main thread bị chặn trong lúc đó. Repo dùng nó để **giả lập** một lần vẽ nặng.

### Canvas

- **Canvas 2D**: một ô pixel, vẽ bằng lệnh JS (`fillRect`, `lineTo`, `fillText`). Không có element nào cho từng nến.
- **Immediate mode vs retained mode**: Canvas là immediate mode. Vẽ xong thì chỉ còn pixel, canvas không nhớ "đây là cây nến số 5". DOM/SVG là retained mode: trình duyệt giữ cây đối tượng và tự vẽ lại. Canvas muốn đổi gì cũng phải xoá và vẽ lại cả khung.
- **Path**: một hình gom từ nhiều lệnh (`moveTo`, `lineTo`, `rect`), rồi tô (`fill`) hoặc kẻ viền (`stroke`) **một lần**.
- **devicePixelRatio (DPR)**: số pixel thật trên một pixel CSS. Màn Retina có DPR = 2. Một canvas rộng 600 px CSS cần 1200 pixel thật, nếu không hình bị mờ.
- **Backing store**: bộ pixel thật bên trong canvas (`canvas.width/height`). Nó khác kích thước CSS (`style.width`).
- **Crisp line (nét sắc)**: đường 1 px đặt ở toạ độ `x + 0.5`. Nó phủ đúng một cột pixel. Đặt ở `x` nguyên thì nét bị nhoè ra hai cột.
- **`ResizeObserver`**: API báo khi kích thước một element đổi. Dùng nó để chỉnh lại backing store.
- **Passive listener**: listener hứa không gọi `preventDefault()`, để trình duyệt cuộn trang ngay. Wheel để zoom cần `{ passive: false }`, vì phải chặn trang cuộn.

### Chart giao dịch

- **Candle / nến OHLC**: gom mọi trade trong một khoảng thời gian thành **O**pen (giá đầu), **H**igh (cao nhất), **L**ow (thấp nhất), **C**lose (giá cuối). Nến xanh: close ≥ open. Nến đỏ: close < open.
- **Wick (bấc / râu nến)**: đường mảnh từ low đến high. **Body (thân)**: hộp từ open đến close.
- **Doji**: nến có open = close. Thân dày 0 px, nên repo vẽ tối thiểu 1 px.
- **Volume**: tổng khối lượng trade trong nến. Vẽ thành cột ở đáy chart.
- **Timeframe / interval**: độ dài một nến (1s, 5s, 15s, 1m, 5m). Đây là "bộ lọc" chính của TradingView.
- **Resample (lấy mẫu lại)**: dựng nến khung lớn từ nến khung nhỏ. Năm nến 1s thành một nến 5s: O = open đầu, C = close cuối, H/L = max/min, V = tổng.
- **Bucket (ô thời gian)**: khoảng `[start, start + size)`. `bucketStart(12:00:07.4, 5s) = 12:00:05`.
- **Crosshair**: hai đường chéo nhau theo chuột, kèm nhãn giá/giờ ở trục.
- **Legend**: dòng O H L C V ở góc trái trên, của nến đang trỏ chuột (hoặc nến mới nhất).
- **Last price line**: đường nét đứt ngang ở giá cuối, kèm nhãn màu trên trục giá.
- **Bar spacing**: số pixel cho một nến. Zoom làm đổi nó.
- **Right offset**: số nến người dùng đã cuộn lùi khỏi nến mới nhất. Bằng 0 nghĩa là đang "follow live".
- **Dirty flag (cờ bẩn)**: biến báo "dữ liệu hoặc giao diện đã đổi từ lần vẽ trước". Sạch thì bỏ qua lần vẽ. Ví dụ: chỉ lau bàn khi bàn có vết bẩn mới.
- **Version counter**: một số nguyên tăng mỗi khi dữ liệu đổi. So `version` với lần vẽ trước là biết dữ liệu có bẩn không, không cần so từng nến.

## What I learned

- Dữ liệu đổi theo tần số mạng (tới 1000 trade/s). Chart vẽ theo tần số màn hình (≤ 60/s). Hai tần số này **tách hẳn**: 1000 trade giữa hai frame chỉ tốn **một** lần vẽ.
- Chart không đi qua React render. React render `ChartWidget` khi đổi bộ lọc (vài lần mỗi phút). Trade, hover, zoom và kéo không làm React render.
- rAF không phải phép màu. Vòng rAF vẽ lại mỗi frame thì vẫn tốn 60 lần vẽ/s cho cùng một hình. Dirty flag làm số lần vẽ bằng số lần dữ liệu thật sự đổi.
- Frame budget là thật: bật **heavy draw** (+20 ms) thì FPS tụt dưới 50 ngay, dù dữ liệu vẫn y nguyên.
- Nến cần **mọi** trade (high, low, volume), nên không được lấy từ dữ liệu đã coalesce.

## Why this matters in Fintech

- Chart là màn hình trader nhìn nhiều nhất. Chart giật hay trễ một giây có thể làm họ đặt lệnh theo giá cũ.
- Khi thị trường biến động mạnh, message rate tăng vọt, đúng lúc trader cần UI mượt nhất. Kiến trúc "data nhanh, vẽ theo frame" giữ chi phí vẽ cố định dù feed nhanh cỡ nào.
- High/Low/Volume là số liệu thật: bỏ sót một trade thì râu nến sai. Vì vậy chart ăn trade **trước** khi coalesce (xem phần Architecture).
- Các sàn thật (TradingView, Binance, Bybit) vẽ chart bằng Canvas hoặc WebGL, không dùng DOM/SVG, vì lý do hiệu năng ở đây.
- Giá trong protocol vẫn là decimal string. Chart đổi sang `number` **chỉ để tính pixel**. Không phép tính tiền nào (số dư, PnL) dùng các số này.

## Core concept

### rAF là gì, và khác `setInterval` thế nào

```text
setInterval(draw, 16)            requestAnimationFrame(draw)
- chạy theo đồng hồ, không biết   - chạy đúng trước lúc trình duyệt vẽ
  khi nào màn hình vẽ             - khớp refresh rate (60/120/144 Hz)
- có thể vẽ 2 lần trong 1 frame   - tối đa 1 lần/frame
  (thừa) hoặc 0 lần (giật)         - tab ẩn → dừng (tiết kiệm pin)
- tab ẩn → vẫn chạy (bị bóp ~1/s)
```

rAF là **one-shot**: muốn lặp thì callback phải tự hẹn frame sau. Xem `startRenderLoop` trong `apps/web/src/chart/render-loop.ts`.

### CSS animation vs rAF

| Dùng CSS animation / transition                          | Dùng rAF                                      |
| -------------------------------------------------------- | --------------------------------------------- |
| Chuyển động khai báo được trước, không phụ thuộc dữ liệu | Hình phụ thuộc dữ liệu thay đổi liên tục      |
| Chấm "LIVE" nhấp nháy, fade, slide, spinner              | Chart, sparkline, heatmap, game               |
| Chỉ `transform`/`opacity` → compositor, không tốn JS     | JS tính toán + vẽ mỗi frame → tốn main thread |

Repo có cả hai: chấm `.live-dot` (CSS `@keyframes live-pulse` trong `apps/web/src/index.css`) và chart (rAF). Đừng dùng rAF chỉ vì nó có sẵn.

### Frame rate và frame budget

```text
1 frame @60 Hz = 16.7 ms
┌────────── JS (rAF callback, React, event handlers) ─────────┬ style ┬ layout ┬ paint ┬ composite ┐
└─────────────────────────────────────────────── 16.7 ms ─────────────────────────────────────────┘
```

Phần JS nên giữ dưới ~10 ms. Bảng "Chart render loop" hiện **Avg/Max draw ms**. Max > 16.7 được tô đỏ.

### Tránh việc thừa mỗi frame

1. **Bỏ frame sạch** (dirty flag): không đổi gì thì không vẽ.
2. **Chỉ duyệt nến đang thấy** (`visibleRange`): giữ 3600 nến, nhưng chỉ vẽ khoảng 90.
3. **Một path cho mỗi màu**: mọi thân nến xanh cùng một `fill()`, mọi thân đỏ một `fill()`. Không đổi `fillStyle` cho từng nến.
4. **Cache resample**: nến 1m chỉ dựng lại khi có trade mới, không dựng lại mỗi frame.
5. **Không setState trong mousemove**: chuột ghi vào một ref, vòng rAF tự đọc.
6. **Không tạo rác**: series sửa tại chỗ (mutable), không tạo mảng mới mỗi trade.

## Architecture

```text
WS ─► StreamSync (seq, không trùng) ─► runtime.ts switch(event.type)
                                         │
                       TRADE_CREATED ────┼──► candleSeries.addTrade(price, qty, server timestamp)   ← Lesson 11
                                         │      (mutable, O(1), version++)  KHÔNG qua batcher
                                         └──► MarketBatcher ─flush─► Zustand stores (Lesson 09/10)

ChartWidget (React: chỉ toolbar + <canvas>, render khi đổi filter)
   │ useEffect mount 1 lần
   ├── ResizeObserver → canvas.width = cssWidth × DPR
   ├── mouse/wheel listeners → ghi vào ref live (crosshair, view), uiVersion++
   └── startRenderLoop
         rAF mỗi frame:
           skipCleanFrames && !dirty ──► skip (metrics.countChartSkip)
           dirty = symbol đổi | candleSeries.version đổi | uiVersion đổi
             └─► drawChart(ctx, frame) ──► metrics.countChartDraw(ms)
```

**Vì sao nến không lấy từ batch?** Batcher coalesce quote/book (chỉ giữ giá mới nhất). Trade không bị coalesce, nhưng bị giới hạn theo symbol và chỉ tới lúc flush. Đổi flush mode sang 500 ms thì nến vẫn phải đúng. Lấy trade ngay ở bước "processed" (sau kiểm seq) làm series độc lập với flush mode. Trade cũng mang `timestamp` của server, nên một trade được replay sau reconnect sẽ rơi vào đúng giây nó xảy ra.

**Vì sao series không phải Zustand?** Không có component nào subscribe. Vòng rAF chỉ cần hỏi "đổi chưa?" mỗi frame. Store immutable phải tạo mảng mới cho mỗi trade (1000 mảng/s làm rác cho GC) chỉ để báo "tham chiếu đã đổi". `version` báo cùng điều đó với giá một phép cộng.

**Vì sao debug toggle là Zustand?** Checkbox cần render lại khi đổi (React), còn vòng rAF đọc `useChartStore.getState()`. Đọc `getState()` không subscribe nên không gây render.

## Implementation

| File                                                   | Vai trò                                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `apps/web/src/chart/timeframes.ts`                     | `TIMEFRAMES` (1s, 5s, 15s, 1m, 5m), `bucketStart`                                                      |
| `apps/web/src/chart/candle-series.ts`                  | `CandleSeries`: nến 1s mỗi symbol (tối đa 3600), `version`, `candles(symbol, tf)` có cache, `resample` |
| `apps/web/src/chart/chart-scale.ts`                    | toán thuần: index↔x, giá↔y, `visibleRange`, `priceRange`, `niceStep`, `zoomView`, `panView`            |
| `apps/web/src/chart/draw-chart.ts`                     | `drawChart(ctx, frame)`: lưới, trục, volume, nến/line, last price, crosshair, legend                   |
| `apps/web/src/chart/render-loop.ts`                    | `startRenderLoop`: rAF + dirty check + đo ms + `stop()`                                                |
| `apps/web/src/features/sdui/widgets/ChartWidget.tsx`   | toolbar (symbol, timeframe, Candles/Line, LIVE / Go live), canvas, listeners, vòng rAF                 |
| `apps/web/src/store/chart-store.ts`                    | debug toggle: `skipCleanFrames`, `heavyDraw`                                                           |
| `apps/web/src/store/metrics-store.ts`                  | `chart: { draws, skipped, avgMs, maxMs }` mỗi giây                                                     |
| `apps/web/src/features/connection/ChartDebugPanel.tsx` | checkbox + bảng Draws/s, Skipped/s, Avg/Max ms, FPS                                                    |
| `apps/web/src/realtime/runtime.ts`                     | `TRADE_CREATED` → `candleSeries.addTrade(...)`, `candleSeries.reset()` khi start                       |

Tính năng giống TradingView: chọn symbol, timeframe 1s–5m, Candles/Line, volume, trục giá phải có nhãn last price, trục thời gian, crosshair có nhãn, legend OHLC + thay đổi %, zoom bằng wheel quanh con trỏ, kéo để pan, double-click để reset, nút "Go live" khi đã cuộn lùi.

## Important code

**Vòng rAF có dirty check** (`apps/web/src/chart/render-loop.ts`):

```ts
const frame = () => {
  if (!running) return;
  if (!options.skipCleanFrames() || options.isDirty()) {
    const start = now();
    options.draw();
    options.onDraw?.(now() - start);
  } else {
    options.onSkip?.();
  }
  // Ask for the NEXT frame after this one: rAF is one-shot, not an interval.
  id = options.frames.request(frame);
};
```

**Dirty = ba thứ** (`ChartWidget.tsx`): symbol, version dữ liệu, version UI. Hàm `draw` ghi lại cái nó vừa vẽ:

```ts
isDirty: () =>
  drawn.symbol !== s.symbol ||
  drawn.data !== candleSeries.version(s.symbol) ||
  drawn.ui !== s.uiVersion,
```

**Một trade = O(1)** (`candle-series.ts`): thường chỉ sửa nến cuối hoặc thêm một nến.

```ts
if (!last || time > last.time) {
  s.base.push({ time, open: price, high: price, low: price, close: price, volume: quantity, trades: 1 });
  if (s.base.length > this.maxBase) s.base.shift();
} else {
  const candle = findFromEnd(s.base, time);
  ...
  if (candle === last) candle.close = price; // trade trễ không được sửa close của nến đã đóng
```

**DPR** (`ChartWidget.tsx`, `draw-chart.ts`): backing store nhân DPR, rồi `setTransform` để code vẽ vẫn dùng pixel CSS.

```ts
canvas.width = Math.round(rect.width * dpr); // ChartWidget: resize()
ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0); // drawChart: đầu mỗi frame
```

**Một path mỗi màu** (`draw-chart.ts`): test `draw-chart.test.ts` kiểm rằng số lần `fill()` luôn là 4, dù có 300 nến.

**Chuột không gây render** (`ChartWidget.tsx`): `onMove` chỉ ghi `s.crosshair` và tăng `s.uiVersion`. `setFollowing` chỉ được gọi khi trạng thái "follow live" **lật** (đúng ↔ sai).

### Q: Chart này làm bằng tool gì, thư viện gì? (câu hỏi của bạn trong buổi học)

Không dùng thư viện chart nào, và không thêm dependency. Toàn bộ là API có sẵn của trình duyệt, viết tay bằng TypeScript:

| Phần            | API trình duyệt                                                      | File                                                 |
| --------------- | -------------------------------------------------------------------- | ---------------------------------------------------- |
| Vẽ              | Canvas 2D (`getContext('2d')`, `rect`, `lineTo`, `fill`, `fillText`) | `apps/web/src/chart/draw-chart.ts`                   |
| Nhịp vẽ         | `requestAnimationFrame` / `cancelAnimationFrame`                     | `apps/web/src/chart/render-loop.ts`                  |
| Kích thước      | `ResizeObserver`, `devicePixelRatio`                                 | `apps/web/src/features/sdui/widgets/ChartWidget.tsx` |
| Tương tác       | `addEventListener` (`mousemove`, `wheel` non-passive, `dblclick`)    | `ChartWidget.tsx`                                    |
| Nến, trục, zoom | Toán TS thuần (không DOM)                                            | `candle-series.ts`, `chart-scale.ts`                 |

React chỉ dựng toolbar và thẻ `<canvas>`. Phần giống TradingView (crosshair, legend, trục giá, zoom/pan) là code tự vẽ, không lấy từ TradingView.

Thư viện thật hay dùng, và vì sao repo không chọn:

- **lightweight-charts** (của TradingView, mã nguồn mở, Canvas): nhanh, đủ tính năng, là lựa chọn hợp lý cho production. Bên trong nó làm đúng những việc lesson này tự viết (rAF, dirty flag, gom path, DPR). Dùng nó thì không học được các việc đó.
- **TradingView Charting Library / Advanced Charts**: bản đầy đủ (indicator, công cụ vẽ), cần xin giấy phép. Quá nặng cho dự án học.
- **ECharts, Chart.js, Recharts**: chart đa dụng. Recharts dùng SVG + React render, nên không hợp với dữ liệu tần số cao (đúng vấn đề lesson này tránh).

Production nên dùng lightweight-charts. Học thì tự viết một lần để hiểu nó làm gì bên trong.

## Common mistakes

- **Quên `cancelAnimationFrame` khi unmount**: vòng lặp chạy mãi, giữ canvas đã tách khỏi trang trong bộ nhớ. StrictMode mount hai lần thì có **hai** vòng chạy song song.
- **setState mỗi message hoặc mỗi mousemove** để vẽ chart: React render lại 1000 lần/s. Đó là lỗi Lesson 07–09 đã sửa cho bảng, giờ lặp lại ở chart.
- **Vẽ lại mỗi frame dù không đổi gì**: tốn CPU và pin. Tắt "skip clean frames" để thấy.
- **Quên DPR**: chart mờ trên màn Retina. Hoặc đặt `canvas.width` bằng kích thước CSS rồi kéo giãn bằng CSS.
- **Đặt lại `canvas.width` mỗi frame**: thao tác này xoá canvas và cấp phát lại bộ nhớ. Chỉ đặt khi resize.
- **Đổi `fillStyle` + `fill()` cho từng nến**: chậm hơn nhiều so với gom một path cho mỗi màu.
- **Lấy nến từ giá đã coalesce**: High/Low sai, vì giá giữa hai frame bị bỏ.
- **Dùng giờ client thay vì giờ server**: trade replay sau reconnect bị dồn vào "bây giờ", tạo một nến khổng lồ.
- **Wheel listener passive**: `preventDefault()` bị bỏ qua, trang vừa cuộn vừa zoom. React `onWheel` là passive, nên repo dùng `addEventListener(..., { passive: false })`.
- **`priceRange` khi giá đi ngang**: max = min nên chia cho 0, NaN lan khắp nơi. Repo đệm một khoảng tối thiểu.

## Performance considerations

- Chi phí một lần vẽ tỉ lệ với **số nến đang thấy** (khoảng 100), không với số nến lưu (3600), cũng không với message rate.
- Ở 1000 msg/s với dirty flag: khoảng 60 lần vẽ/s (mỗi frame đều có trade mới). Ở 1 msg/s: khoảng 1 lần vẽ/s, 59 frame bị skip.
- Hover làm bẩn mọi frame chuột di chuyển. Vẫn ≤ 60 lần vẽ/s, vì rAF gộp mọi mousemove giữa hai frame.
- Tab ẩn: rAF dừng, chart không vẽ. Series vẫn nhận trade (O(1)), nên quay lại tab là thấy đủ nến.
- `resample` duyệt cả 3600 nến 1s, nhưng chỉ khi có trade mới **và** đang xem khung khác 1s, tối đa một lần mỗi frame. Nếu cần nhanh hơn: duy trì nến khung lớn tăng dần (incremental) thay vì dựng lại.
- `shift()` trên mảng 3600 phần tử là O(n), nhưng chỉ chạy khoảng 1 lần/s (một nến mới mỗi giây). Một ring buffer thật (Lesson 05 có `RingBuffer` ở api) bỏ được chi phí này. Chưa cần ở đây.
- Khi canvas quá nặng: tách hai lớp canvas (lớp nến tĩnh và lớp crosshair), vẽ trong `OffscreenCanvas` + Web Worker, hoặc chuyển sang WebGL.

## Interview questions

1. `requestAnimationFrame` khác `setInterval(fn, 16)` thế nào? Khi tab ẩn thì sao?
2. Frame budget ở 60 Hz và 120 Hz là bao nhiêu? Điều gì xảy ra khi một callback rAF mất 25 ms?
3. Vì sao chart giao dịch dùng Canvas thay vì một `<div>` hay `<rect>` SVG cho mỗi nến?
4. 1000 trade/s đổ vào chart. Có bao nhiêu lần React render, bao nhiêu lần vẽ canvas? Vì sao?
5. Dirty flag là gì? Một dirty check sai (quên một nguồn thay đổi) gây lỗi gì? (Gợi ý: đổi symbol mà chart không vẽ lại.)
6. Khi nào dùng CSS animation thay vì rAF?
7. devicePixelRatio là gì? Vì sao chart bị mờ trên MacBook?
8. Vì sao nến phải dựng từ mọi trade, không từ giá đã coalesce?
9. Vì sao bucket theo timestamp của server, không theo giờ nhận ở client?
10. Resample 1s → 1m làm thế nào? O, H, L, C, V lấy từ đâu?
11. Vì sao giá vẫn là string trong protocol, nhưng chart lại dùng `number`?
12. Làm sao để mousemove không làm React render lại?

## Things I should remember

- Data rate ≠ draw rate ≠ React render rate. Chart chỉ vẽ ở tần số màn hình, và chỉ khi bẩn.
- rAF là one-shot, phải tự gọi lại. Luôn có `stop()` để huỷ.
- Canvas: đặt `width/height` theo DPR khi resize, `setTransform(dpr…)` khi vẽ, `+0.5` cho nét 1 px.
- Gom path theo màu. Chỉ duyệt phần đang thấy.
- Dữ liệu tần số cao + người đọc là vòng rAF thì dùng **mutable + version**. Người đọc là component React thì dùng **immutable + selector**.
- CSS animation cho chuyển động đơn giản. rAF cho hình phụ thuộc dữ liệu.

## Exercises

1. Ở 1 msg/s, ghi lại Draws/s và Skipped/s khi bật rồi tắt "skip clean frames". Làm lại ở 1000 msg/s. Giải thích vì sao chênh lệch nhỏ đi.
2. Bật "heavy draw". Ghi FPS. Rê chuột trên chart: crosshair có giật không? Chấm LIVE (CSS) có còn nhấp nháy đều không?
3. Đổi flush mode sang `throttle 500 ms`. Bảng giá cập nhật 2 lần/s, nhưng chart vẫn mượt. Giải thích bằng sơ đồ Architecture.
4. Tách crosshair sang một canvas thứ hai chồng lên trên, để hover không phải vẽ lại nến. Đo Avg draw ms trước và sau.
5. Thêm đường MA(20) (trung bình close của 20 nến gần nhất) cho khung đang xem. Chỉ tính lại khi `version` đổi.
6. Thêm `GET /api/market/candles?symbol=&tf=&limit=` (REST, lịch sử) để chart có dữ liệu ngay khi mở trang, rồi nối nến live vào. Xử lý nến cuối bị trùng giữa REST và WS.
7. Thay `base.shift()` bằng ring buffer. Viết test cho trường hợp vòng quanh (wrap-around).
8. Mở DevTools → Performance, ghi 5 s ở 1000 msg/s. Tìm `drawChart` trong flame chart và đo thời gian thật của nó.
