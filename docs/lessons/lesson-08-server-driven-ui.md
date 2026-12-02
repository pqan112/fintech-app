# Lesson 08 — Server-driven UI

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/06-dynamic-ui](../fintech/06-dynamic-ui.md)

## Mục tiêu

Server gửi mô tả dashboard dạng `{ id, component, props }`. Client validate từng widget, tra registry để render, và hiện fallback an toàn cho mọi thứ không hợp lệ. Server không bao giờ gửi HTML hay code.

## Đã làm

- Shared `packages/shared/src/rest/layout.ts`:
  - `WidgetSchema` (discriminated union theo `component`, props `z.strictObject` có giới hạn), `LayoutDocumentSchema` (`version: 1`, `variant`, tối đa 20 widget);
  - `parseWidget` / `parseLayout`: không bao giờ throw, trả slot `widget` hoặc `invalid` (`NOT_AN_OBJECT` / `UNKNOWN_COMPONENT` / `INVALID_PROPS`).
- Api `apps/api/src/layout/`: `LayoutModule`, `GET /api/layout?variant=default|compact|broken` (sai thì 400), layout là hằng số TS. `broken` cố ý chứa component lạ, symbol sai, prop thừa `onClick`, `limit` quá lớn, chuỗi thay vì object.
- Web:
  - `api/http.ts`: thêm `getUnknownJson`. `api/layout.ts`: `fetchLayout`;
  - `features/sdui/`: `registry.tsx`, `DynamicDashboard.tsx` (nút chọn variant, built-in layout), `FallbackWidget.tsx`, `WidgetErrorBoundary.tsx`, widgets `MetricCard`, `OrderBookWidget`, `TradeTable`, `ChartPlaceholder`;
  - `store/market-store.ts`: `recentTrades` (20 trade mới nhất / symbol) + `useRecentTrades`;
  - `App.tsx`: dashboard nằm trên panel WebSocket. `index.css`: grid widget.

## Quyết định

- `trade-table` dùng `recentTrades` mới trong store (bạn đồng ý). Mảng giới hạn 20, bất biến.
- `chart` đăng ký trong registry với placeholder. Canvas + rAF ở Lesson 11 (bạn đồng ý).
- Layout là hằng số TS trong api, không dùng DB (bạn đồng ý). Layout hợp lệ có kiểu `Widget[]`, nên lỗi gõ sai bị compile bắt.
- Validate **từng widget**. Envelope sai (version lạ, quá nhiều widget, lỗi mạng) thì dùng built-in layout.
- Props strict (key lạ bị từ chối), khác server event lenient. Lý do trong doc 06, "Strict props, lenient events".
- Layout qua REST, không qua WS: cấu hình chậm, fetch một lần.
- Registry là mapped type: thiếu component cho một tên là lỗi compile. Có một cast duy nhất (correlated union), có giải thích.
- Error boundary là lớp thứ ba (bug runtime). Không thêm dependency (`react-error-boundary`): class 30 dòng là đủ, và để thấy cơ chế.

## Pitfall

- TS 6 với `noImplicitOverride`: class component phải ghi `override` cho `state`, `render`, `componentDidCatch`.
- Cắt `depth` trong selector sẽ tạo object mới mỗi lần gọi (pitfall của Lesson 07). Repo cắt trong thân render.

## Test

- shared 32 (+7, `rest/layout.test.ts`): layout hợp lệ, component lạ, prop thừa `html`, props sai kiểu / ngoài giới hạn, widget không phải object, envelope sai (version 2, variant lạ, 21 widget).
- api 74 (+5, `layout.controller.spec.ts`): mặc định `default`, variant lạ hoặc mảng thì 400, mọi layout qua được parser dùng chung, `default`/`compact` không có widget lỗi, `broken` có đúng thứ tự lý do.
- web 83 (+1, `market-store.test.ts`): `recentTrades` mới nhất trước, giới hạn 20, mảng mới mỗi trade.
- Typecheck, lint, `vite build` pass. Smoke qua Vite proxy: `/api/layout` trả 3 variant, `variant=admin` trả 400.

## Quan sát

`pnpm db:up` → `pnpm dev` → http://localhost:5173

1. Panel **Server-driven dashboard** ở trên cùng. Variant `default`: 3 metric card, chart placeholder, order book BTC 5 mức, trade BTC 10 dòng. Dòng trạng thái: "6 widgets · 0 rejected".
2. Bấm **compact**: layout đổi ngay, không build lại web.
3. Bấm **broken**: "7 widgets · 5 rejected". Ô viền đỏ đứt nét cho `promo: UNKNOWN_COMPONENT`, `doge-book: INVALID_PROPS`… Chuỗi `<img onerror>` **không** xuất hiện và không chạy. BTC card và SOL trades vẫn chạy.
4. DevTools → Network → **Offline**, rồi đổi variant: dòng đỏ "Using built-in layout: …" và một BTC card dự phòng. Bật lại Online để WS reconnect.
5. Bỏ tick ETHUSDT ở bảng Market: card ETH đứng yên, các card khác vẫn chạy (selective subscription).
6. Sửa `apps/api/src/layout/layouts.ts` (đổi thứ tự widget), api tự restart, bấm lại variant: thứ tự đổi theo.

## Câu hỏi trong buổi

(không có)
