# Lesson 03 — Mock market-data engine + live price

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/07-websocket-performance](../fintech/07-websocket-performance.md) (rate control), [fintech/02-message-protocol](../fintech/02-message-protocol.md) (event mới)

## Mục tiêu

Có nguồn market data giả lập, giống thật, với rate điều chỉnh lúc chạy (1 / 10 / 100 / 500 / 1000 msg/s), tách khỏi tầng WebSocket.

## Đã làm

- `apps/api/src/market/`:
  - `MarketDataProvider` + token `MARKET_DATA_PROVIDER`;
  - `MockMarketDataProvider`: random walk bằng integer tick, bid/ask, trade, order book top 10;
  - `price-math.ts`, `random.ts` (PRNG có seed), `MarketModule`.
- `realtime/market-event-publisher.ts`: đẩy event của provider tới client đã subscribe. Đã xoá `StubMarketFeed`.
- Protocol: `ORDER_BOOK_UPDATE`, `SIMULATOR_STATUS`, command `SET_RATE`, `MARKET_RATES`.
- Web: nút chọn rate, `msg/s` đo thật, `OrderBookTable`.

## Quyết định

- `SET_RATE` qua WS (bạn chọn). Rate là global, server broadcast `SIMULATOR_STATUS`. Chỉ bản gửi cho người gửi có `requestId`.
- Timer ~50 ms, mỗi lần emit một lô event. Budget tính theo thời gian **thật** (`performance.now`), tối đa 1 s.
- Giá là integer tick trong engine, chỉ chuyển sang decimal string ở edge.
- Order book gửi snapshot, không gửi diff.
- `useFactory` + token, vì interface biến mất lúc runtime và constructor nhận options.

## Pitfall

Bản đầu giả định timer nổ đúng 50 ms: rate 1000 chỉ đo được 850 msg/s trên Windows. Sau khi tính theo thời gian thật: 1007 msg/s.

## Test

Shared 21, api 36, web 9. Smoke test WS thật: 10 / 98.5 / 1007 msg/s.

## Quan sát

Tick cả 3 symbol rồi bấm **1000 msg/s**: `msg/s` lên ~1000 và UI giật (có chủ ý, Lesson 07/09 sửa). Mở 2 tab, đổi rate ở một tab: tab kia cập nhật ngay.
