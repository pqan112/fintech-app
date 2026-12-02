# Lesson 07 — Zustand + external store + useSyncExternalStore

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/08-react-external-store](../fintech/08-react-external-store.md) (phần Lesson 07)

## Mục tiêu

Đưa state realtime ra khỏi React. Pipeline `WsClient → ConnectionManager → FaultInjector → StreamSync / OrderSync` ghi vào store. Mỗi component chỉ subscribe lát state nó cần, không còn `useState` cho từng message. Kết quả: một tick BTC chỉ làm dòng BTC render lại, không làm cả panel render lại.

## Đã làm

- Dependency: `zustand` 5.1 (web).
- Store:
  - `apps/web/src/store/external-store.ts`: store tự viết (`getSnapshot` / `subscribe` / `setState`), hook `useExternalStore` dùng `useSyncExternalStore`;
  - `metrics-store.ts`: metrics debug, dùng store tự viết. Bộ đếm mutable, snapshot bất biến được publish mỗi 250 ms. Kèm hook `useRenderCount`;
  - `market-store.ts`, `orders-store.ts`, `connection-store.ts`: Zustand, có actions dạng hàm thường và selector hooks (`useQuote`, `useBook`, `useIsOpen`, `useIsSubscribed`…).
- Realtime:
  - `realtime/runtime.ts`: `startRealtime()` dựng pipeline ngoài React, chứa switch exhaustive, trả về `dispose`. Object `realtime` chứa các lệnh cho UI;
  - `realtime/describe-notice.ts`: text log của notice (chuyển nguyên từ hook cũ);
  - xoá `realtime/useConnection.ts` (17 `useState`).
- UI: `ConnectionPanel` giờ chỉ là layout. Tách thành `ConnectionStatus`, `SessionInfo`, `ConnectionControls`, `BadFrameControls`, `RecoveryPanel`, `DebugLog`, `RenderCounts`, `RateSelector`, `MarketTable` (mỗi `MarketRow` tự subscribe symbol của nó), `OrderBookPanel`, `OrdersPanel`. `App.tsx` gọi `useEffect(() => startRealtime(), [])`.
- Bảng **Renders** mới: số lần render mỗi giây và tổng, theo từng component.

## Quyết định

- Zustand cho state domain (market, orders, connection). Store tự viết cho metrics (bạn đồng ý), vì đây là chỗ dạy rõ nhất quy tắc "snapshot bất biến, publish theo nhịp".
- Thêm bảng đếm render ngay lesson này (bạn đồng ý), để thấy tận mắt selective subscription.
- Pipeline là module state (`current` trong `runtime.ts`), không nằm trong `useRef`. React chỉ start và stop nó. `startRealtime` lần hai sẽ dispose lần một (StrictMode).
- Actions là hàm thường bên ngoài store (`marketActions.applyPrice`). Transport gọi chúng mà không cần React.
- Cập nhật bất biến từng dòng: `patchRow` giữ nguyên tham chiếu các dòng khác. Selective subscription dựa đúng vào điều này.
- Selector trả primitive khi có thể (`useIsOpen` trả boolean): nút bấm chỉ render lại khi enable/disable đổi.
- `useRenderCount` đếm trong `useEffect` (lúc commit), không đếm trong thân render. Nó cũng không notify, để tránh vòng lặp.
- **Chưa** batching: mỗi frame vẫn là một lần ghi store. Lesson này sửa _ai_ render, Lesson 09 sửa _bao nhiêu lần_.

## Pitfall

- Selector tạo object mới (`(s) => ({ a: s.a })`) làm `useSyncExternalStore` báo "getSnapshot should be cached" hoặc render vô hạn. Mọi selector trong repo đều trả primitive hoặc tham chiếu có sẵn trong state.

## Test

- web 82 (thêm 18):
  - `external-store.test.ts` (4): notify, unsubscribe, snapshot giữ tham chiếu, cùng giá trị thì không notify;
  - `metrics-store.test.ts` (5): đếm không notify, publish notify một lần, snapshot cũ không bị sửa, rate theo giây, reset;
  - `market-store.test.ts` (4): tick BTC giữ tham chiếu dòng ETH, selector ETH không "bắn" khi BTC đổi, snapshot thay thế;
  - `runtime.test.ts` (5): frame vào store (qua REST snapshot rồi WS), tick market không đụng orders store, metrics publish theo nhịp, lệnh đi qua manager, dispose / start lần hai (StrictMode).
- shared 25, api 69: không đổi, vẫn pass. Typecheck, lint, `vite build` pass.

## Quan sát

`pnpm db:up` → `pnpm dev` → http://localhost:5173

1. Tick cả 3 symbol, chọn **1000 msg/s**. Mở bảng **Renders**:
   - `MarketRow:BTCUSDT`, `MarketRow:ETHUSDT`… có renders/s cao (theo tốc độ tick của symbol đó);
   - `OrdersTable` chỉ tăng khi có order đổi (~1 lần / 1.5 s);
   - `ConnectionControls`, `RateSelector`, `MarketTable` đứng yên;
   - `ConnectionStatus` tăng ~1 lần / 5 s (RTT của PONG).
2. Bỏ tick ETHUSDT: `MarketRow:ETHUSDT` về 0/s, BTC vẫn chạy.
3. Đổi symbol ở Order book: chỉ `OrderBookPanel` tăng.
4. So với Lesson 06: trước đây cả panel (log, orders, nút) render lại theo **mỗi** frame.

## Câu hỏi trong buổi

(không có)
