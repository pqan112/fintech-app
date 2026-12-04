# Testing real-time (WebSocket / Socket.IO)

> **Lesson 15**: cách test một app realtime. Gồm ba tầng test, mock ở đâu, data giả tất định, convergence test và cách tránh flaky.
>
> Code: `apps/web/src/realtime/convergence.test.ts`, `apps/web/src/realtime/testing/` (`fake-io-server.ts`, `scripted-market.ts`, `seeded-random.ts`, `fake-frames.ts`), `apps/api/src/realtime/testing/io-test-app.ts`.
>
> Bản tóm tắt: [lesson-15-testing-realtime](../lessons/lesson-15-testing-realtime.md).

## Thuật ngữ (đọc trước)

Frame, handshake: xem [01-websocket-basics](01-websocket-basics.md). seq, gap, duplicate, replay, idempotent: xem [04-sequence-and-replay](04-sequence-and-replay.md). REST snapshot: xem [05-rest-websocket-sync](05-rest-websocket-sync.md). Batching, coalescing: xem [07-websocket-performance](07-websocket-performance.md). Ack, room, transport: xem [11-production-considerations](11-production-considerations.md).

- **Unit test**: test một hàm hoặc class, không có mạng, không có server. Nhanh (mili giây). Ví dụ: `SequenceTracker` nhận `101, 102, 104` thì báo gap.
- **Integration test**: test nhiều phần thật ghép lại, có mạng thật trên `localhost`. Ví dụ: app Nest thật + `socket.io-client` thật.
- **Test pyramid (kim tự tháp test)**: nhiều unit test ở đáy (rẻ, nhanh), ít integration test hơn ở giữa, rất ít end-to-end (E2E) ở đỉnh (đắt, chậm). Giống kiểm tra từng linh kiện trước, rồi mới lái thử cả chiếc xe.
- **E2E (end-to-end)**: test qua trình duyệt thật và server thật, như người dùng bấm. Dự án này chưa có (công cụ thường dùng: Playwright).
- **Mock**: đồ giả thay cho một phụ thuộc thật. Ví dụ `vi.mock('socket.io-client')` thay cả thư viện bằng object giả.
- **Fake**: một bản thật nhưng đơn giản của phụ thuộc. Ví dụ `startFakeIoServer()` là server Socket.IO **thật**, nhưng câu trả lời do test quyết định. Fake an toàn hơn mock, vì code của mình vẫn nói chuyện qua giao thức thật.
- **Fixture**: dữ liệu mẫu viết sẵn cho test. Ví dụ hàm `price(seq)` trong `runtime.test.ts` tạo một frame `PRICE_UPDATE`.
- **Deterministic (tất định)**: chạy lại bao nhiêu lần cũng ra đúng kết quả cũ. Ngược lại là non-deterministic.
- **Seed / seeded random**: số hạt giống cho bộ sinh số ngẫu nhiên. Cùng seed thì cùng dãy số. Giống xáo bài theo một công thức ghi lại được: ai xáo theo công thức đó cũng ra cùng thứ tự bài.
- **Flaky test**: test lúc pass lúc fail mà code không đổi. Thường do chờ theo thời gian cố định, phụ thuộc thứ tự, hoặc tài nguyên không được dọn.
- **Fake timers**: đồng hồ giả của Vitest (`vi.useFakeTimers()`). Test tự "tua" thời gian (`vi.advanceTimersByTime(1000)`), không phải chờ thật. Chỉ dùng cho code không có socket thật, vì socket thật cần đồng hồ thật.
- **Polling assertion (`eventually`)**: kiểm tra lặp lại mỗi vài mili giây cho đến khi đúng hoặc hết hạn. Dùng để chờ một việc **sẽ** xảy ra.
- **Negative proof (chứng minh phủ định)**: chứng minh một việc **không** xảy ra, ví dụ "không tự reconnect". Không có sự kiện nào để chờ, nên phải chờ một khoảng cố định rồi kiểm tra.
- **Fault injection**: cố ý gây lỗi (bỏ frame, giữ frame lại) để xem hệ thống tự hồi phục thế nào.
- **Convergence (hội tụ)**: dù đường đi khác nhau (mất frame, replay, snapshot), trạng thái cuối của client vẫn **bằng** trạng thái của server.
- **Invariant (bất biến)**: điều luôn phải đúng, bất kể đường đi. Ví dụ: "mỗi trade được đếm đúng một lần".
- **Mutation test (thủ công)**: cố ý làm hỏng code (ví dụ cho duplicate đi qua) và xem test có fail không. Nếu test vẫn pass thì test đó không bảo vệ được gì.
- **Tail loss**: mất frame **cuối cùng** của một đợt. Gap chỉ lộ ra khi có frame sau nó, nên nếu không còn frame nào đến thì client không biết mình đang thiếu.
- **Leak (rò rỉ)**: listener, timer hoặc socket không được dọn. Kết quả: event bị xử lý 2 lần, test treo, hoặc RAM tăng dần.

## What I learned

- Test realtime khác test REST ở 6 điểm: dữ liệu do server đẩy, có thời gian, có lifecycle kết nối, có thứ tự và seq, có nhiều client, và phải dọn tài nguyên. Chi tiết ở phần Q bên dưới.
- Mock ở **biên của mình**, không mock thư viện. Repo dùng server Socket.IO thật trong test, không dùng `vi.mock('socket.io-client')`.
- Data giả phải tất định: frame viết tay có seq cố định, hoặc random có seed.
- Câu hỏi quan trọng nhất của fintech là "sau khi mạng tệ, client có **bằng** server không". Test kiểu này gọi là convergence test. Nó kiểm tra trạng thái cuối, không kiểm tra từng bước.
- `eventually()` dùng để chờ việc sẽ xảy ra. `sleep()` cố định chỉ dùng cho negative proof.

## Why this matters in Fintech

- Một lỗi realtime trong app thường chỉ làm UI hiện sai một lúc. Trong trading, nó có thể làm **giá sai**, **số dư sai** hoặc **một trade bị đếm hai lần**. Người dùng sẽ đặt lệnh dựa trên con số sai đó.
- Lỗi mạng xảy ra hằng ngày (wifi yếu, đổi mạng 4G, proxy công ty). Code recovery (gap → RESYNC → snapshot) chỉ chạy khi có lỗi, nên nếu không cố ý gây lỗi trong test thì code đó gần như không bao giờ được chạy thử.
- Test có seed cho phép **chạy lại đúng lỗi**. Khi CI fail một lần với seed 42, bạn chạy lại seed 42 trên máy mình và thấy đúng lỗi đó.

## Core concept

### Ba tầng test trong repo

```text
           ▲ ít, chậm        E2E (trình duyệt thật)          — chưa có, xem Exercises
           │
           │   Integration   Nest app thật + socket.io-client thật
           │                 apps/api/src/realtime/realtime.gateway.spec.ts (io-test-app.ts)
           │                 MockMarketDataProvider với seededRandom
           │
           │   Component     Server Socket.IO thật, kịch bản do test viết
           │                 socket-client.test.ts, runtime.test.ts, convergence.test.ts
           │                 (fake-io-server.ts, scripted-market.ts)
           │
           ▼ nhiều, nhanh    Unit: không socket, frame viết tay, fake timers
                             sequence-tracker, stream-sync, market-batcher, backoff,
                             fault-injector, mock-market-data-provider
```

Mỗi tầng trả lời một câu hỏi khác:

| Tầng        | Câu hỏi                                             | Mock / fake gì                                           |
| ----------- | --------------------------------------------------- | -------------------------------------------------------- |
| Unit        | Logic có đúng với từng trường hợp không?            | Input viết tay, callback giả (`sendResync`), fake timers |
| Component   | Client có nói chuyện đúng giao thức Socket.IO thật? | Server thật, kịch bản do test viết                       |
| Integration | Server thật có gửi đúng thứ client chấp nhận?       | Không giả gì ngoài nguồn giá (seeded mock provider)      |
| Convergence | Sau lỗi mạng, client có bằng server?                | Server giả có buffer replay, fault injector có seed      |

### Mock ở đâu

```text
  test ──► code của mình ──► [biên] ──► thư viện ──► mạng ──► server
                               ▲
                       giả ở ĐÂY (inject qua RealtimeDeps)
```

- Giả **những gì mình không muốn phụ thuộc**: REST (`fetchMarketSnapshot`), `requestAnimationFrame` (`fakeFrames`), xúc xắc fault (`faultRandom`), nguồn giá (`seededRandom`).
- **Không** giả thư viện mạng. Mock `socket.io-client` thì bạn chỉ test được việc mock trả về gì. Server thật trên `127.0.0.1` port 0 chỉ tốn vài mili giây.

### Đợi đúng cách

| Muốn chứng minh                          | Dùng                    | Ví dụ                                                |
| ---------------------------------------- | ----------------------- | ---------------------------------------------------- |
| Việc X **sẽ** xảy ra                     | `eventually(check)`     | "state về CONNECTED", "đã nhận frame chung"          |
| Việc X **không** xảy ra                  | `sleep(n)` rồi `expect` | "không tự reconnect", "duplicate không bị đếm lần 2" |
| Thời gian của logic thuần (không socket) | `vi.useFakeTimers()`    | backoff 1 s, 2 s, 4 s; provider tick mỗi 50 ms       |

## Architecture

Convergence test (Lesson 15) chạy toàn bộ pipeline client:

```text
 scriptedMarket (sự thật phía server: mọi frame, quote hiện tại, buffer replay)
     │ next()                          ▲ replayFrom(seq)        ▲ snapshot()
     ▼                                 │                        │
 fake Socket.IO server ── 'event' ──►  │  ◄── RESYNC (ack) ──   │  ◄── fetchMarketSnapshot (giả REST)
     │                                                          │
     ▼  WebSocket thật trên 127.0.0.1                           │
 SocketClient ─► FaultInjector (drop 5%, delay 10%, seed) ─► StreamSync ─► MarketBatcher ─► store
                                                                │
                                                 candleSeries (đếm MỌI trade)

 Cuối test:  store.quote        == market.quote()
             tổng trade trong nến == market.tradesAfter(snapshotSeq)
```

## Implementation

1. `seeded-random.ts`: mulberry32, khoảng 10 dòng. Cùng seed thì cùng dãy số.
2. `scripted-market.ts`: giữ **mọi** frame của một stream. Vì vậy nó vừa phát frame live, vừa trả snapshot, vừa replay, vừa trả lời "client **phải** thấy gì".
3. `runtime.ts`: thêm `RealtimeDeps.faultRandom`. Đây là thay đổi duy nhất trong code app. App không truyền gì thì vẫn dùng `Math.random`.
4. `convergence.test.ts`: bật Drop + Delay, đẩy 400 frame, tắt lỗi, gửi thêm một frame sạch, rồi kiểm tra trạng thái cuối và các bộ đếm.
5. Leak test trong `socket-client.test.ts`: 3 lần reconnect, 1 frame thì `onEvent` chỉ được gọi đúng 1 lần.
6. Api: thêm `eventually()` trong `io-test-app.ts`. Hai chỗ `setTimeout` cố định (200 ms, 50 ms) dùng để chờ việc sẽ xảy ra được đổi sang polling.

## Important code

Server giả trả lời RESYNC giống gateway thật: frame replay trước, ack sau (`convergence.test.ts`):

```ts
server.reply('RESYNC', ({ symbol, fromSeq }) => {
  for (const frame of market.replayFrom(fromSeq)) server.send(frame);
  return { ok: true, data: { status: 'replayed', symbol, fromSeq, toSeq: market.lastSeq() } };
});
```

Kiểm tra trạng thái cuối, không kiểm tra từng bước:

```ts
await eventually(() => {
  expect(t.shown()).toEqual(t.market.quote());
  expect(t.tradesCounted()).toBe(t.market.tradesAfter(HISTORY));
}, 3000);

// Negative proof: frame còn bị giữ (≤ 500 ms) đến muộn thành duplicate, không được đếm lại.
await sleep(600);
expect(t.tradesCounted()).toBe(t.market.tradesAfter(HISTORY));
```

Chứng minh lỗi đã thật sự xảy ra. Nếu thiếu đoạn này, test vẫn pass ngay cả khi fault injector không làm gì:

```ts
expect(faults.dropped).toBeGreaterThan(0);
expect(sync?.gaps).toBeGreaterThan(0);
expect(sync?.replays).toBeGreaterThan(0);
expect(sync?.snapshots).toBe(1); // replay đủ sửa, không cần snapshot lại
```

Dependency injection cho xúc xắc (`runtime.ts`):

```ts
const injector = new FaultInjector((event) => {
  /* route */
}, deps.faultRandom);
```

## Common mistakes

- **`sleep(30)` để chờ frame đến.** Máy CI chậm hơn máy bạn, nên test sẽ fail ngẫu nhiên. Dùng `eventually`. (`runtime.test.ts` vẫn còn `delivered = sleep(30)`, xem Exercises.)
- **Mock `socket.io-client`.** Test pass nhưng không chứng minh được gì về reconnect, ack hay thứ tự packet.
- **Dùng `Math.random` trong test.** Fail một lần thì không chạy lại được đúng lỗi đó.
- **Chỉ test đường đi suôn sẻ.** Code recovery chỉ chạy khi có lỗi, nên phải cố ý gây lỗi.
- **Kiểm tra trạng thái cuối mà không kiểm tra lỗi đã xảy ra.** Nếu `dropped = 0` thì test "convergence" chẳng chứng minh gì.
- **Quên dọn dẹp.** Phải đóng server và gọi `dispose()` trong `afterEach`. Nếu không, socket của test trước sẽ gửi frame vào test sau.
- **Port cố định (`3000`).** Hai file test chạy song song sẽ tranh port. Dùng `listen(0)` để OS tự chọn port trống.
- **Fake timers + socket thật.** `vi.useFakeTimers()` cũng thay `setTimeout` mà Socket.IO dùng bên trong, nên kết nối treo. Tách logic thời gian ra khỏi transport (`backoff.ts`, `flush-scheduler.ts`) rồi mới dùng fake timers.

## Performance considerations

- Server thật trên localhost khởi động khoảng 10–50 ms. Rẻ, không cần tránh.
- Convergence test đẩy 400 frame và bị nhiều lần RESYNC, nhưng chỉ mất khoảng 1–2 s. Phần lớn thời gian là `sleep(600)` cho negative proof.
- Test api dùng chung Postgres nên chạy tuần tự (`fileParallelism: false`). Test realtime không cần DB.

## Interview questions

1. Test một WebSocket client khác test một REST client ở đâu?
2. Bạn mock gì và không mock gì khi test Socket.IO? Vì sao?
3. Làm sao để test reconnect mà không chờ backoff thật nhiều giây?
4. Test của bạn fail 1 trong 50 lần chạy CI. Bạn điều tra thế nào?
5. Làm sao chứng minh client không bao giờ đếm một trade hai lần khi mạng chập chờn?
6. Khi nào được dùng `sleep` cố định trong test?
7. "Tail loss" là gì? Hệ thống của bạn phát hiện nó thế nào?

### Q: Test WebSocket có điểm gì cần lưu ý so với app thông thường? (câu hỏi của bạn trong buổi học)

| App thường (REST)                 | Realtime (WebSocket / Socket.IO)                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------- |
| Gọi request → `expect(response)`. | Server **tự đẩy** dữ liệu. Test phải chờ: `next('WELCOME')`, `eventually(...)`.                 |
| Không có trạng thái kết nối.      | Có lifecycle. Phải test lúc mất mạng (`dropTransport`), lúc server đá ra (`kick`), lúc offline. |
| Ít phụ thuộc thời gian.           | Backoff, heartbeat, batching theo frame. Fake timers cho logic thuần, đồng hồ thật cho socket.  |
| Mỗi request độc lập.              | Có thứ tự và seq. Phải cố ý tạo gap, duplicate, reorder (fault injection).                      |
| Một client.                       | Nhiều client: room, broadcast, client A không nhận data của client B.                           |
| Dọn dẹp dễ.                       | Socket, listener, timer phải được dọn. Nếu không, test treo hoặc event bị xử lý hai lần.        |

Thêm một điểm riêng cho fintech: ngoài "đúng từng message", còn phải test **hội tụ** (convergence), tức là sau lỗi mạng con số cuối phải bằng server.

### Q: Cách test như thế nào, dùng mock data hay sao? (câu hỏi của bạn trong buổi học)

Có dùng data giả, nhưng phải **tất định** và đặt **đúng chỗ**:

- Unit: frame viết tay với seq cố định (`price(101)`, `price(102)`, `price(104)`).
- Component / convergence: `scriptedMarket(symbol, seededRandom(42))` sinh frame, đồng thời giữ "sự thật" để so sánh.
- Integration (api): `MockMarketDataProvider` với `seededRandom`. Đây chính là mock mode của app (Lesson 03).
- Thứ được giả là **nguồn dữ liệu**: giá, REST, rAF, xúc xắc. **Kênh truyền** vẫn là Socket.IO thật.
- Không bao giờ dùng data sàn thật: nó không tất định, cần mạng, và không thể tạo lỗi theo ý mình.

## Things I should remember

- Mock biên của mình, đừng mock thư viện mạng.
- Seed mọi thứ ngẫu nhiên.
- `eventually` cho việc sẽ xảy ra. `sleep` chỉ cho việc không xảy ra, và ghi comment lý do.
- Test convergence kiểm tra **trạng thái cuối** và **bằng chứng lỗi đã xảy ra**.
- Thử làm hỏng code (mutation) một lần để chắc test bắt được lỗi.
- Tail loss: gap chỉ lộ khi có frame sau. Stream giá liên tục nên tự lộ trong khoảng 1 giây. Stream hiếm (orders) cần heartbeat mang `lastSeq` nếu muốn phát hiện sớm.

## Exercises

1. Đổi `delivered = sleep(30)` trong `runtime.test.ts` sang cách chờ theo điều kiện. Gợi ý: chờ `metrics` đếm đủ N frame.
2. Chạy convergence test với 20 seed khác nhau trong một vòng `for` (đây là ý tưởng của property-based testing). Có seed nào fail không?
3. Thêm case "replay buffer không đủ": `RESYNC` trả `unavailable` khi `fromSeq` quá cũ. Kiểm tra client chuyển sang REST snapshot (`sync.snapshots === 2`) và vẫn hội tụ. Chú ý: trade trước snapshot thì không đếm lại được.
4. Viết load test nhỏ: 200 `socket.io-client` cùng subscribe vào api thật ở rate 1000. Đo `GET /api/metrics` (event loop lag, bytes out).
5. (E2E) Thử Playwright: mở dashboard, bấm "Simulate Network Failure", chờ chữ CONNECTED xuất hiện lại.
