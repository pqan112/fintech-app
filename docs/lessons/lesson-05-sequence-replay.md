# Lesson 05 — Sequence numbers + gap detection + replay

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/04-sequence-and-replay](../fintech/04-sequence-and-replay.md)

## Mục tiêu

Mỗi event market có seq theo stream (symbol), dùng chung cho mọi client. Client phát hiện gap và duplicate, rồi tự phục hồi: replay từ ring buffer của server nếu còn, còn không thì dùng snapshot. Có nút Drop / Delay Messages để nhìn thấy cơ chế này chạy.

## Đã làm

- Shared:
  - envelope thêm `stream` (`control` | `market:<SYMBOL>`), `streams.ts`;
  - command `RESYNC`; event `REPLAY_COMPLETE`, `MARKET_SNAPSHOT`; `WELCOME.epoch`.
- Api:
  - `ring-buffer.ts`, `market-stream.ts` (seq, buffer 2000, last-value cache);
  - publisher đánh số và serialize một lần, `resync()`;
  - `ClientConnection.send` chỉ cho control event; `sendFrame` cho frame market;
  - `CommandHandler` xử lý `RESYNC`.
- Web:
  - `sequence-tracker.ts`, `stream-sync.ts`, `fault-injector.ts`;
  - `useConnection` nối pipeline;
  - panel có Drop / Delay Messages, bộ đếm và bảng stream.

## Quyết định

- Thêm field `stream` vào envelope (bạn chọn A). Control giữ seq theo connection. Market có seq toàn cục theo symbol, nên replay được qua các socket.
- Fault injection đặt ở client (bạn chọn B), và chỉ đụng frame market. Server không có code debug.
- Buffer 2000 frame mỗi symbol (bạn chọn C): khoảng 6 s ở 1000 msg/s.
- Replay không có code riêng ở client: frame replay đi qua cùng luật `check → apply`.
- Snapshot tạm gửi qua WS (`MARKET_SNAPSHOT`). Lesson 06 chuyển sang REST.
- Đổi tên so với plan: `RESYNC_COMPLETE` thành `REPLAY_COMPLETE`. Nhánh snapshot có event riêng (`MARKET_SNAPSHOT`), nên tên "replay" chính xác hơn.
- Thêm `epoch` (không có trong plan) để client không coi seq của server mới là duplicate.

## Pitfall

- Test cũ "không có market event sau UNSUBSCRIBED" so `e.seq > unack.seq`. Sau lesson này hai seq thuộc hai stream khác nhau, nên đã đổi sang so vị trí trong mảng.
- Server restart mà không có epoch: client bỏ mọi frame vì tưởng là duplicate, UI đứng yên mà không báo lỗi.

## Test

- shared 25: stream sai type bị từ chối, `REPLAY_COMPLETE`, `MARKET_SNAPSHOT`, `RESYNC`.
- api 56:
  - `ring-buffer.spec.ts`, `market-stream.spec.ts` (đánh số, replay, refuse khi bị ghi đè hoặc khác epoch, snapshot);
  - gateway (WS thật): WELCOME có epoch, seq liên tục, cùng event có cùng seq trên 2 client, RESYNC replay với frame giống hệt, RESYNC ngoài buffer trả snapshot.
- web 49:
  - `sequence-tracker.test.ts`;
  - `stream-sync.test.ts` (gap 101/102/104, duplicate, replay xả pending, snapshot, snapshot cũ, hổng còn lại sau replay, stream độc lập, reconnect, epoch, unsubscribe);
  - `fault-injector.test.ts`.
- Smoke với api đang chạy, 1000 msg/s:
  - ngắt 1 s: mất 328 frame, nhận `REPLAY_COMPLETE 1023..1425`;
  - ngắt 9 s: mất 2968 frame, nhận `MARKET_SNAPSHOT seq 4736`.

## Quan sát

`pnpm dev` → http://localhost:5173

1. Tick BTCUSDT, chọn 10 msg/s, bấm **Drop Messages**. Log hiện `market:BTCUSDT Expected N, Received N+1, GAP DETECTED → RESYNC`, rồi `REPLAYED`. `gaps` và `replays` tăng; giá vẫn chạy đúng.
2. Bấm **Delay Messages**. Ngoài gap, `duplicates ignored` cũng tăng, vì frame bị giữ tới muộn sau khi replay đã lấp hổng.
3. Chọn 1000 msg/s, bấm **Simulate Network Failure**. Sau khi reconnect, log có gap lớn và `REPLAYED`.
4. Chọn 1000 msg/s, bấm **Freeze** (mất khoảng 8 s mới reconnect). Thời gian ngắt vượt cửa sổ buffer, nên log hiện `SNAPSHOT at seq …`.
5. Restart api: log hiện `server epoch changed`, và `last seq` bắt đầu lại từ số nhỏ.

## Câu hỏi trong buổi

(không có)
