# Lesson 10 — Rendering performance: virtualization + memo, đo bằng Profiler

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/08-react-external-store](../fintech/08-react-external-store.md) (các mục "Lesson 10")

## Mục tiêu

Giảm chi phí **mỗi lần render** và đo được nó. Một trade tape 10 000 dòng, bật/tắt virtualization và `memo` ngay trên UI. Thời gian render đo bằng React Profiler.

## Đã làm

- Dependency: `@tanstack/react-virtual` 3.14 (web).
- `store/trade-tape-store.ts`: store riêng, 10 000 trade mới nhất (mọi symbol), mới nhất trước, tái dùng object trade cũ.
- `features/trades/TradeTape.tsx`: checkbox **virtualized** và **memo rows**; `VirtualTape` (`useVirtualizer`, key theo `tradeId`, một khối `translateY`) và `PlainTape`; hiện "rows in DOM".
- `features/trades/TradeRow.tsx`: `TradeRow` và `MemoTradeRow`.
- `features/perf/ProfiledSection.tsx`: `<Profiler>` → `metrics.countRenderTime`. Bọc `MarketTable`, `OrdersPanel`, `TradeTape`.
- `store/metrics-store.ts`: `renderTime` (ms/s, commits/s, max ms theo khu vực). `RenderCounts.tsx`: bảng `RenderTimes`.
- `realtime/runtime.ts`: flush ghi thêm vào tape. Batcher nhận `maxTradesPerSymbol: TAPE_LIMIT` (trước là 20).
- `index.css`: `.tape`, `.tape-row` (22 px, khớp `ROW_HEIGHT`).

## Quyết định

- Dùng `@tanstack/react-virtual`, không tự viết (bạn chọn). Thư viện tính dòng nào đang thấy; repo tự quyết cách vẽ.
- Tape 10 000 trade (bạn đồng ý).
- Profiler chỉ đo ở dev (bạn đồng ý).
- Tape là store riêng: quote/book không bao giờ báo cho tape.
- Dịch **một khối** chứa các dòng (`items[0].start`), không đặt `transform` cho từng dòng như ví dụ chuẩn. Vì vậy prop duy nhất của dòng là `trade`, và `memo` có tác dụng.
- Key theo `tradeId` (`getItemKey`), không theo index.
- Giới hạn trade của batcher nâng từ 20/symbol lên `TAPE_LIMIT`: UI giờ giữ 10 000, mà một symbol có thể lấp đầy tape. Nếu giữ 20, tape sẽ thiếu trade khi throttle 500 ms.
- Tắt rule lint `react-hooks/incompatible-library` đúng một dòng, có comment: rule dành cho React Compiler, repo không dùng.
- Checkbox là `useState` cục bộ: không ai khác cần chúng.

## Pitfall

- `pnpm add` lần đầu báo `Failed to save the manifest file: Access is denied. (os error 5)`: `package.json` bị khoá tạm trên Windows. Chạy lại thì được.
- Kiểu `typeof TradeRow` không nhận `memo(...)` (`MemoExoticComponent`). Dùng `ComponentType<{ trade: TradeCreated }>`.

## Test

- web 107 (+6):
  - `trade-tape-store.test.ts` (4): mới nhất trước, giữ object cũ, cắt ở 10 000, lô rỗng không notify;
  - `metrics-store.test.ts` (+1): cộng ms Profiler theo khu vực theo giây;
  - `runtime.test.ts` (+1): trade vào tape khi flush, tick giá không báo cho tape.
- shared 32, api 74: không đổi. Typecheck, lint, `vite build` pass.
- Virtualization và `memo` **chưa** có test render (repo vẫn chưa có jsdom). Kiểm bằng typecheck và quan sát.

## Quan sát

`pnpm db:up` → `pnpm dev` → http://localhost:5173. 1000 msg/s, tick cả 3 symbol, chờ khoảng 1 phút cho tape đầy.

1. Mục **Trade tape**, virtualized + memo: "rows in DOM" khoảng 34. Bảng Renders: `TradeRow` renders/s nhỏ (chỉ dòng mới).
2. Tắt **memo rows**: `TradeRow` renders/s tăng (mọi dòng trong khung render lại mỗi flush), `TradeTape` ms/s tăng.
3. Tắt **virtualized**: "rows in DOM" 10 000. Bảng **Render time**: `TradeTape` ms/s tăng mạnh. FPS ở bảng Pipeline giảm.
4. Plain + memo tắt: trường hợp xấu nhất.
5. DevTools → Elements: đếm số `.tape-row` trong từng chế độ.

Chưa đo bằng trình duyệt thật trong buổi này. Bảng số đo ở doc 08 để trống, là bài tập 6.

## Câu hỏi trong buổi

(không có)
