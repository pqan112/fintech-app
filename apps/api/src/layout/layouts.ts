import type { LayoutDocument, LayoutVariant, Widget } from '@fintech/shared';

/**
 * Lesson 08: the layouts the server can send. Plain constants on purpose: changing one
 * needs an api restart, but no web rebuild. A real app would keep them in a DB or CMS.
 *
 * Valid layouts are typed Widget[], so a typo in a real layout is a compile error here.
 */
const DEFAULT_WIDGETS: Widget[] = [
  {
    id: 'btc-price',
    component: 'metric-card',
    props: { title: 'BTC price', symbol: 'BTCUSDT', field: 'price' },
  },
  {
    id: 'eth-price',
    component: 'metric-card',
    props: { title: 'ETH price', symbol: 'ETHUSDT', field: 'price' },
  },
  {
    id: 'sol-price',
    component: 'metric-card',
    props: { title: 'SOL price', symbol: 'SOLUSDT', field: 'price' },
  },
  { id: 'btc-chart', component: 'chart', props: { symbol: 'BTCUSDT' } },
  { id: 'btc-book', component: 'order-book', props: { symbol: 'BTCUSDT', depth: 5 } },
  { id: 'btc-trades', component: 'trade-table', props: { symbol: 'BTCUSDT', limit: 10 } },
  { id: 'tx-history', component: 'transaction-history', props: { visibleRows: 14 } },
];

const COMPACT_WIDGETS: Widget[] = [
  {
    id: 'eth-bid',
    component: 'metric-card',
    props: { title: 'ETH bid', symbol: 'ETHUSDT', field: 'bid' },
  },
  {
    id: 'eth-ask',
    component: 'metric-card',
    props: { title: 'ETH ask', symbol: 'ETHUSDT', field: 'ask' },
  },
  { id: 'eth-trades', component: 'trade-table', props: { symbol: 'ETHUSDT', limit: 5 } },
];

/**
 * Deliberately broken, to watch the client defend itself. Typed unknown[], because the
 * compiler would (rightly) refuse it as Widget[].
 */
const BROKEN_WIDGETS: unknown[] = [
  DEFAULT_WIDGETS[0],
  // Not in the registry: the client must not try to "render HTML".
  { id: 'promo', component: 'html-banner', props: { html: '<img src=x onerror="alert(1)">' } },
  // Symbol outside the enum.
  { id: 'doge-book', component: 'order-book', props: { symbol: 'DOGEUSDT', depth: 5 } },
  // An extra prop the component does not declare.
  {
    id: 'btc-card-onclick',
    component: 'metric-card',
    props: { title: 'BTC', symbol: 'BTCUSDT', field: 'price', onClick: 'fetch("//evil")' },
  },
  // Out of range.
  { id: 'huge-table', component: 'trade-table', props: { symbol: 'BTCUSDT', limit: 100000 } },
  'not even an object',
  { id: 'sol-trades', component: 'trade-table', props: { symbol: 'SOLUSDT', limit: 5 } },
];

export const LAYOUTS: Record<LayoutVariant, LayoutDocument> = {
  default: { version: 1, variant: 'default', widgets: DEFAULT_WIDGETS },
  compact: { version: 1, variant: 'compact', widgets: COMPACT_WIDGETS },
  broken: { version: 1, variant: 'broken', widgets: BROKEN_WIDGETS },
};
