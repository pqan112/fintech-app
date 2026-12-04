# Lesson 15 — Testing real-time

- **Commit:** (chờ commit)
- **Kiến thức:** [fintech/12-testing-realtime](../fintech/12-testing-realtime.md) (toàn bộ: ba tầng test, mock ở đâu, chờ đúng cách, convergence, tail loss)

## Mục tiêu

Biết test một app realtime khác test REST ở đâu, mock cái gì, và chứng minh được: sau khi mạng mất frame hoặc trễ frame, client vẫn **bằng** server.

## Đã làm

- `apps/web/src/realtime/testing/seeded-random.ts`: random có seed (mulberry32), dùng riêng cho test.
- `apps/web/src/realtime/testing/scripted-market.ts`: sự thật phía server cho một stream (`next`, `snapshot`, `replayFrom`, `quote`, `tradesAfter`). Giá tính bằng cent nguyên rồi đổi sang decimal string.
- `apps/web/src/realtime/runtime.ts`: `RealtimeDeps.faultRandom`, truyền vào `FaultInjector`.
- `apps/web/src/realtime/convergence.test.ts` (mới, 2 test):
  - Drop 5% + Delay 10% trên 400 frame, sau đó quote khớp server, mỗi trade được đếm đúng một lần, 1 snapshot, replay > 0.
  - Tail loss: frame cuối bị drop thì client đứng yên, không biết mình thiếu, cho đến khi frame kế tiếp lộ ra gap.
- `socket-client.test.ts`: 3 lần reconnect không nhân đôi listener.
- Api: `eventually()` trong `testing/io-test-app.ts`. `realtime.gateway.spec.ts` (200 ms) và `security.spec.ts` (50 ms) đổi sang polling. Các `sleep` dùng cho negative proof được giữ và có comment.

## Quyết định

- Test component dùng server Socket.IO thật, không `vi.mock` thư viện (đã như vậy từ lúc migrate; lesson này ghi lại lý do).
- Convergence test kiểm tra **trạng thái cuối và bằng chứng lỗi đã xảy ra**, không kiểm tra thứ tự recovery. Timing socket là thật nên đường đi có thể khác giữa các lần chạy.
- Thêm `faultRandom` vào `RealtimeDeps` thay vì thay `Math.random` toàn cục: inject rõ ràng, không ảnh hưởng test khác.
- Seeded random của web là bản copy riêng cho test, không chuyển vào `packages/shared`, vì app web không dùng nó.
- Không thêm dependency. Playwright và load test chỉ là bài tập.

## Pitfall

- **Tail loss**: mất frame cuối thì không ai biết, cho đến frame sau. Convergence test phải gửi thêm một frame sạch sau khi tắt lỗi.
- Test convergence mà không kiểm tra `dropped > 0` thì có thể pass trong khi không có lỗi nào được tạo ra.
- `vi.useFakeTimers()` cùng socket thật làm kết nối treo. Chỉ dùng fake timers cho logic thuần.

## Test

- web 144 (+3): convergence ×2, listener leak ×1. Chạy `convergence.test.ts` 5 lần liên tiếp đều pass (~1.9 s).
- Mutation thủ công, cả hai đều làm test fail như mong đợi: (1) server ack RESYNC mà không gửi frame → cả 2 test fail; (2) `StreamSync` cho duplicate đi qua → test drop + delay fail.
- api: 7 file spec realtime (48 test) pass. Toàn bộ suite api **chưa chạy được** vì Docker/Postgres không chạy trên máy lúc kiểm tra.
- typecheck, lint pass.

## Quan sát (how to see it in the running app)

- `pnpm --filter @fintech/web exec vitest run src/realtime/convergence.test.ts`
- Trong app: bật Drop + Delay trong debug panel, chờ vài giây, tắt lỗi. Số gaps, duplicates, replays tăng, nhưng giá vẫn khớp. Đây là kịch bản convergence test tự động hoá.

## Câu hỏi trong buổi

- Test WebSocket khác app thường ở đâu? → [fintech/12 Q1](../fintech/12-testing-realtime.md#q-test-websocket-có-điểm-gì-cần-lưu-ý-so-với-app-thông-thường-câu-hỏi-của-bạn-trong-buổi-học)
- Test dùng mock data hay sao? → [fintech/12 Q2](../fintech/12-testing-realtime.md#q-cách-test-như-thế-nào-dùng-mock-data-hay-sao-câu-hỏi-của-bạn-trong-buổi-học)
