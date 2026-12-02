# Dynamic UI / Server-driven UI

> Lesson 08 viết toàn bộ doc này. Cố ý giữ nhỏ: 4 widget, 3 layout, không CMS, không DB.

## Thuật ngữ (đọc trước)

- **Server-driven UI (SDUI)**: server quyết định màn hình có **những gì** (widget nào, thứ tự, tham số), client quyết định **vẽ thế nào**. Giống thực đơn nhà hàng: khách (server) gọi món theo số, bếp (client) nấu theo công thức của bếp. Khách không mang nồi vào bếp.
- **Layout**: danh sách widget server gửi về. Trong repo: `{ version, variant, widgets: [...] }`.
- **Widget**: một ô trên dashboard, mô tả bằng `{ id, component, props }`. Ví dụ `{ component: 'order-book', props: { symbol: 'BTCUSDT', depth: 5 } }`.
- **Component name**: chuỗi định danh như `'metric-card'`. Đây là **dữ liệu**, không phải code.
- **Props**: tham số truyền vào component React, ví dụ `symbol`, `depth`.
- **Registry**: bảng tra `tên → component` nằm trong code client (`registry.tsx`). Tên không có trong bảng thì không render được gì, ngoài fallback.
- **Fallback**: khung thay thế an toàn khi widget không hợp lệ, ví dụ "promo: UNKNOWN_COMPONENT". Giống biển "món này tạm hết": khách vẫn ăn được các món khác.
- **Built-in layout**: layout dự phòng đóng gói sẵn trong client, dùng khi cả layout server bị từ chối hoặc request lỗi. Trang không bao giờ trống.
- **Variant**: một trong vài layout đặt tên sẵn (`default`, `compact`, `broken`). Ở production, variant thường chọn theo user, quốc gia, A/B test.
- **A/B test**: chia user thành nhóm A và B, cho mỗi nhóm một giao diện khác nhau, đo nhóm nào tốt hơn.
- **Feature flag**: công tắc bật/tắt tính năng từ server mà không phát hành bản mới.
- **XSS (Cross-Site Scripting)**: kẻ tấn công chèn được script vào trang của bạn. Script chạy với quyền của user: đọc token, đặt lệnh, rút tiền. `<img src=x onerror="...">` là ví dụ kinh điển: ảnh lỗi → `onerror` chạy code.
- **`dangerouslySetInnerHTML`**: cách React chèn HTML thô vào DOM. Tên có chữ "dangerously" vì nó bỏ qua cơ chế escape của React.
- **Escape**: biến ký tự đặc biệt thành văn bản thường. JSX `{text}` tự escape: `"<img>"` hiện ra đúng là chữ `<img>`, không thành thẻ ảnh.
- **Strict object (zod `z.strictObject`)**: schema **từ chối** mọi key không khai báo. Ngược với `z.object` (bỏ qua key lạ). Xem zod ở [02-message-protocol](02-message-protocol.md).
- **Discriminated union**: xem [02-message-protocol](02-message-protocol.md). Ở đây field phân biệt là `component` thay vì `type`.
- **Correlated union**: TypeScript không hiểu rằng `widget.component` và `widget.props` "đi cặp" khi tra qua một bảng. Vì vậy cần một cast có giải thích.
- **Mapped type**: kiểu TypeScript tạo ra bằng cách duyệt từng tên, ví dụ `{ [C in WidgetComponent]: ... }`. Thiếu một tên là lỗi compile.
- **Error boundary**: component React (bắt buộc là class) bắt lỗi khi render của cây con. Chỉ nhánh đó hiện fallback, phần còn lại của trang vẫn chạy.
- **Defense in depth (nhiều lớp phòng thủ)**: không trông vào một lớp duy nhất. Ở đây: schema chặn dữ liệu xấu, registry chặn component lạ, error boundary chặn bug.
- **Selector, selective subscription**: xem [08-react-external-store](08-react-external-store.md).

## What I learned

- SDUI là chia việc: server gửi **dữ liệu mô tả** màn hình, client giữ **code** vẽ màn hình. Server chỉ chọn trong thực đơn client có sẵn.
- An toàn đến từ ba lớp: schema đóng (zod, strict, có giới hạn), registry (tên → component có sẵn), error boundary (bug một widget không làm sập trang).
- Validate **từng widget**, không all-or-nothing. Một widget sai chỉ thành một ô fallback.
- Có hai mức lỗi: envelope sai (version lạ, quá nhiều widget) thì dùng built-in layout; một widget sai thì dùng fallback ô đó.
- Layout là cấu hình chậm, đi qua REST. Dữ liệu trong widget vẫn đi qua WS store từ Lesson 07.

## Why this matters in Fintech

- **Tốc độ thay đổi**: sàn cần thêm card cảnh báo rủi ro, ẩn tính năng margin ở quốc gia bị cấm, hay chạy banner khuyến mãi ngay hôm nay. App mobile phải chờ App Store duyệt vài ngày, user cũ vài tuần mới cập nhật. SDUI đổi được ngay.
- **Tuân thủ (compliance)**: hiển thị khác nhau theo khu vực pháp lý. Logic "ai thấy gì" nằm ở server, một chỗ, dễ audit.
- **Rủi ro bảo mật cao hơn app thường**: trang trading có quyền đặt lệnh, rút tiền. Nếu server (hoặc CMS, hoặc proxy bị chiếm) gửi được HTML/JS tuỳ ý, một lỗi ở đó thành XSS trên mọi user. Vì vậy SDUI trong fintech **luôn** là schema đóng, không bao giờ là "server gửi HTML".
- **Không được làm trắng trang**: một widget hỏng không được che mất giá và nút huỷ lệnh. Đó là lý do có fallback từng ô và built-in layout.

## Core concept

```text
Server gửi:   { id: 'btc-book', component: 'order-book', props: { symbol: 'BTCUSDT', depth: 5 } }
                                 │                         │
Client:          registry['order-book'] = OrderBookWidget   │
                                 └──────── <OrderBookWidget symbol="BTCUSDT" depth={5} />
```

Server điều khiển **cái gì** và **tham số**. Client điều khiển **code chạy**. Chuỗi `'order-book'` chỉ là khoá tra bảng. Nó không bao giờ được `eval`, `import()` động hay chèn làm HTML.

### Vì sao không gửi HTML?

| Cách                                                  | Linh hoạt | An toàn   | Ghi chú                              |
| ----------------------------------------------------- | --------- | --------- | ------------------------------------ |
| Server gửi HTML, client `dangerouslySetInnerHTML`     | rất cao   | **không** | một chuỗi xấu = XSS                  |
| Server gửi JS / URL module để `import()`              | cao nhất  | **không** | server chạy code tuỳ ý trên máy user |
| Server gửi `{ component, props }`, client có registry | vừa       | **có**    | chỉ chọn được trong thực đơn         |
| Không SDUI, layout cứng trong client                  | thấp      | có        | đổi gì cũng phải phát hành bản mới   |

Repo chọn dòng 3. Cái giá: thêm một loại widget mới vẫn cần phát hành client (thêm vào registry). Server chỉ sắp xếp và cấu hình những widget client đã có.

### Hai mức lỗi

| Mức      | Ví dụ                                                                                 | Client làm gì                                  |
| -------- | ------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Envelope | `version: 2`, `variant: 'admin'`, 21 widget, body không phải object, request lỗi mạng | dùng **built-in layout** + hiện lý do          |
| Widget   | component lạ, props sai kiểu, props thừa key, widget không phải object                | ô đó thành **fallback**, các ô khác vẫn render |
| Runtime  | bug trong code widget (throw khi render)                                              | **error boundary** bắt, ô đó thành fallback    |

### Strict props, lenient events: vì sao khác Lesson 02?

Server event dùng `z.object`: key lạ bị **bỏ qua**, để server mới thêm field mà client cũ vẫn chạy (forward compatibility). Props widget dùng `z.strictObject`: key lạ bị **từ chối**. Lý do:

- Prop client không hiểu nghĩa là client không vẽ được đúng thứ server muốn. Fallback thấy rõ tốt hơn một widget âm thầm khác đi.
- Key như `html`, `onClick`, `style` là dấu hiệu có gì sai. Nên thấy nó trên màn hình, không nên lặng lẽ bỏ đi.

Cái giá: server muốn thêm prop mới phải biết client đủ mới chưa. Production thường giải bằng `minClientVersion` hoặc client gửi version lên khi xin layout. Repo chưa làm.

## Architecture

```text
API (apps/api/src/layout)                     WEB (apps/web/src)
LAYOUTS (hằng số TS, 3 variant)
GET /api/layout?variant=… ─── REST ──────► api/layout.ts  fetchLayout()
  variant validate bằng zod (400 nếu sai)        │ getUnknownJson → unknown
                                                  ▼
                              packages/shared  parseLayout()
                                envelope sai ─► { ok:false } ─► BUILT_IN_LAYOUT
                                từng widget: parseWidget()
                                  ├ { kind:'widget', widget }
                                  └ { kind:'invalid', reason, detail }
                                                  ▼
                              features/sdui/DynamicDashboard
                                widget  ─► WidgetErrorBoundary ─► renderWidget() ─► registry
                                invalid ─► FallbackWidget
                                                  │ selector (Lesson 07)
                                                  ▼
                              store/market-store (dữ liệu từ WebSocket)
```

- **REST cho layout**: layout đổi vài lần một ngày, cần lấy một lần khi mở trang. Nếu muốn đẩy layout mới khi đang mở trang, có thể gửi một event `LAYOUT_CHANGED` qua WS để báo client fetch lại. WS báo "có thay đổi", REST trả nội dung, giống Lesson 06.
- **Schema ở `packages/shared`**: api dùng nó để typecheck layout của mình (`Widget[]`), web dùng nó để validate. Một nguồn sự thật.
- Widget **không** nhận dữ liệu giá từ layout. Layout chỉ nói "symbol nào", widget tự subscribe store. Layout là cấu hình, store là dữ liệu: hai tần số khác nhau.

## Implementation

| File                                                                       | Vai trò                                                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/rest/layout.ts`                                       | `WidgetSchema` (discriminated union theo `component`), `LayoutDocumentSchema`, `parseWidget`, `parseLayout` |
| `apps/api/src/layout/layouts.ts`                                           | 3 layout: `default`, `compact`, `broken` (cố ý sai)                                                         |
| `apps/api/src/layout/layout.controller.ts`                                 | `GET /api/layout?variant=`                                                                                  |
| `apps/web/src/api/http.ts`                                                 | thêm `getUnknownJson` (fetch, không validate, trả `unknown`)                                                |
| `apps/web/src/api/layout.ts`                                               | `fetchLayout` = fetch + `parseLayout`                                                                       |
| `apps/web/src/features/sdui/registry.tsx`                                  | registry + `renderWidget`                                                                                   |
| `apps/web/src/features/sdui/DynamicDashboard.tsx`                          | chọn variant, fetch, built-in layout, render slot                                                           |
| `apps/web/src/features/sdui/FallbackWidget.tsx`, `WidgetErrorBoundary.tsx` | hai lớp fallback                                                                                            |
| `apps/web/src/features/sdui/widgets/*`                                     | `MetricCard`, `OrderBookWidget`, `TradeTable`, `ChartPlaceholder`                                           |
| `apps/web/src/store/market-store.ts`                                       | thêm `recentTrades` (20 trade mới nhất / symbol) cho `trade-table`                                          |

## Important code

Schema: mỗi component một cặp `component` + props strict, mọi số đều có giới hạn.

```ts
// packages/shared/src/rest/layout.ts
export const WidgetSchema = z.discriminatedUnion('component', [
  widget(
    'metric-card',
    z.strictObject({ title: TitleSchema, symbol: MarketSymbolSchema, field: MetricFieldSchema }),
  ),
  widget(
    'order-book',
    z.strictObject({ symbol: MarketSymbolSchema, depth: z.number().int().min(1).max(10) }),
  ),
  widget(
    'trade-table',
    z.strictObject({ symbol: MarketSymbolSchema, limit: z.number().int().min(1).max(20) }),
  ),
  widget('chart', z.strictObject({ symbol: MarketSymbolSchema })),
]);
```

Envelope giữ `widgets` là `unknown[]`, rồi validate từng cái. Đây là chỗ biến "một widget hỏng" thành "một ô fallback", thay vì "cả trang hỏng":

```ts
export function parseLayout(raw: unknown): ParseLayoutResult {
  const envelope = LayoutDocumentSchema.safeParse(raw);
  if (!envelope.success) return { ok: false, error: … };
  const { version, variant, widgets } = envelope.data;
  return { ok: true, layout: { version, variant, slots: widgets.map(parseWidget) } };
}
```

Registry: mapped type ép đủ mỗi tên một component. Thêm `'heatmap'` vào schema mà quên registry thì lỗi compile.

```tsx
// apps/web/src/features/sdui/registry.tsx
type Registry = { [C in WidgetComponent]: ComponentType<WidgetPropsOf<C>> };

const registry: Registry = {
  'metric-card': MetricCard,
  'order-book': OrderBookWidget,
  'trade-table': TradeTable,
  chart: ChartPlaceholder,
};

export function renderWidget(widget: Widget) {
  const Component = registry[widget.component] as ComponentType<typeof widget.props>;
  return <Component {...widget.props} />;
}
```

Cast duy nhất ở đây là vì "correlated union": TypeScript không suy được rằng `registry[widget.component]` nhận đúng `widget.props`. Cast an toàn vì zod đã kiểm cặp `component` + `props`, và `Registry` buộc mỗi tên với props của chính nó. Cách thay thế là `switch (widget.component)` có `assertNever`: không cần cast, nhưng mỗi widget mới thêm một `case`. Bảng tra vẫn là hình ảnh "registry" rõ nhất.

Fallback hiện chuỗi từ server qua JSX text, nên React tự escape:

```tsx
// FallbackWidget.tsx: detail = '"html-banner" is not in the registry'
<div className="muted">{detail}</div>
```

Hai mức fallback trong `DynamicDashboard.tsx`:

```tsx
.then((result) => setState(result.ok ? { kind: 'ok', layout: result.layout } : builtIn(result.error)))
…
slot.kind === 'widget'
  ? <WidgetErrorBoundary widgetId={slot.widget.id}>{renderWidget(slot.widget)}</WidgetErrorBoundary>
  : <FallbackWidget title={`${slot.id}: ${slot.reason}`} detail={…} />
```

Trade-table cần lịch sử ngắn, nên store giữ mảng giới hạn 20, bất biến (mảng mới mỗi trade):

```ts
applyTrade: (trade) =>
  patchRow(trade.symbol, (row) => ({
    lastTrade: trade,
    recentTrades: [trade, ...(row?.recentTrades ?? [])].slice(0, RECENT_TRADES_LIMIT),
  })),
```

## Common mistakes

- **Render HTML từ server** (`dangerouslySetInnerHTML`) "vì chỉ là banner". Banner đến từ CMS, CMS bị chiếm thì mọi user bị XSS.
- **`import()` động theo tên từ server** (`import(\`./widgets/\${name}\`)`): biến server thành người chọn code chạy. Registry tĩnh mới là hợp đồng.
- **Validate cả layout một lần** (`z.array(WidgetSchema)`): một widget sai làm cả trang trắng.
- **Không giới hạn số** (`depth`, `limit`, số widget): server gửi `limit: 100000` thì client render 100k dòng và treo.
- **Không có built-in layout**: API lỗi thì màn hình trading trống, user không thấy cả nút huỷ lệnh.
- **Spread mọi props của server vào DOM element** (`<div {...props}>`): `style`, `href="javascript:…"`, `onClick` lọt vào. Props chỉ truyền vào component đã khai báo kiểu.
- **Đặt dữ liệu realtime vào layout**: layout là cấu hình, fetch một lần. Giá phải đến từ store, nếu không mỗi tick phải gửi lại layout.
- **Selector tạo object mới** khi cắt `depth` (`useMarketStore(s => ({...book, bids: book.bids.slice(0, depth)}))`): render vô hạn. Repo cắt trong thân render (`OrderBookWidget.tsx`), selector vẫn trả tham chiếu có sẵn. Xem [08-react-external-store](08-react-external-store.md).

## Performance considerations

- Layout fetch **một lần** mỗi lần đổi variant. Không ảnh hưởng tần số WS.
- Mỗi widget subscribe lát riêng (`useQuote(symbol)`, `useBook(symbol)`, `useRecentTrades(symbol)`). Widget ETH không render lại khi BTC tick, giống Lesson 07.
- `recentTrades` tạo một mảng 20 phần tử mỗi trade. Ở 1000 msg/s vẫn rẻ, nhưng `TradeTable` render lại theo mỗi trade. Lesson 09 (batching) sẽ gom lại.
- `OrderBookWidget` cắt `depth` mỗi lần render. Tối đa 10 phần tử, không cần `useMemo`.
- `DynamicDashboard` không đọc market store nên chỉ render khi đổi variant hoặc layout về.

## Interview questions

1. Server-driven UI là gì? Khác gì với việc server render HTML (SSR)?
2. Vì sao không cho server gửi HTML hay JS cho client render? Nêu một ví dụ tấn công cụ thể.
3. Registry giải quyết vấn đề gì? Nếu cần một loại widget hoàn toàn mới thì có đổi được chỉ từ server không?
4. Vì sao validate từng widget thay vì cả layout? Khi nào thì nên từ chối cả layout?
5. Props dùng strict, event dùng lenient. Vì sao khác nhau? Cái giá của strict là gì, và giải thế nào?
6. Error boundary bắt được lỗi gì, không bắt được lỗi gì (gợi ý: event handler, async)?
7. Layout nên đi qua REST hay WebSocket? Nếu cần đổi layout ngay khi user đang mở trang thì làm sao?

## Things I should remember

- Server chọn **cái gì**, client giữ **code**. Tên component là khoá tra bảng, không phải code.
- Ba lớp: schema đóng + có giới hạn → registry → error boundary.
- Validate từng widget. Envelope sai thì dùng built-in layout. Trang không bao giờ trắng.
- Chuỗi từ server chỉ đi qua JSX text, React tự escape.
- Layout là cấu hình (REST, chậm). Giá là dữ liệu (WS → store, nhanh).

## Exercises

1. Đổi `limit` của `btc-trades` trong `apps/api/src/layout/layouts.ts` thành `50`. Lỗi xuất hiện ở đâu: compile, test, hay trên màn hình?
2. Thêm widget `spread-card` (hiện `ask - bid`). Thêm vào `WidgetSchema` trước, xem `registry.tsx` báo lỗi gì. Lưu ý: không trừ bằng `Number`, giá là decimal string.
3. Viết tạm một widget throw khi render, thêm vào registry và layout `default`. Xác nhận chỉ ô đó thành "crashed", phần còn lại vẫn chạy. Sau đó xoá.
4. Sửa `LayoutDocumentSchema` để từ chối hai widget trùng `id`. Nên từ chối cả layout hay chỉ widget thứ hai? Lập luận.
5. Thiết kế (không cần code): event WS `LAYOUT_CHANGED { variant, version }` làm client fetch lại layout. Seq của nó thuộc stream nào?
