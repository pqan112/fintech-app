import { describe, expect, it } from 'vitest';
import { LAYOUT_VERSION, WIDGET_COMPONENTS, parseLayout, parseWidget } from './layout.js';

const doc = (widgets: unknown[]) => ({ version: LAYOUT_VERSION, variant: 'default', widgets });
const btcCard = {
  id: 'btc',
  component: 'metric-card',
  props: { title: 'BTC', symbol: 'BTCUSDT', field: 'price' },
};

describe('parseLayout (Lesson 08)', () => {
  it('lists every registry component', () => {
    expect(WIDGET_COMPONENTS).toEqual([
      'metric-card',
      'order-book',
      'trade-table',
      'chart',
      'transaction-history',
    ]);
  });

  it('accepts a valid layout and keeps the order of widgets', () => {
    const result = parseLayout(
      doc([
        btcCard,
        { id: 'ob', component: 'order-book', props: { symbol: 'ETHUSDT', depth: 5 } },
        { id: 'tr', component: 'trade-table', props: { symbol: 'SOLUSDT', limit: 10 } },
        { id: 'ch', component: 'chart', props: { symbol: 'BTCUSDT' } },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.layout.slots.map((s) => s.kind)).toEqual([
      'widget',
      'widget',
      'widget',
      'widget',
    ]);
    expect(result.layout.slots[1]).toEqual({
      kind: 'widget',
      widget: { id: 'ob', component: 'order-book', props: { symbol: 'ETHUSDT', depth: 5 } },
    });
  });

  it('one bad widget becomes an invalid slot; the others still render', () => {
    const result = parseLayout(doc([btcCard, { id: 'x', component: 'html-banner', props: {} }]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.layout.slots[0]?.kind).toBe('widget');
    expect(result.layout.slots[1]).toMatchObject({
      kind: 'invalid',
      id: 'x',
      component: 'html-banner',
      reason: 'UNKNOWN_COMPONENT',
    });
  });

  it('rejects a prop the component does not declare (html, onClick...)', () => {
    const slot = parseWidget(
      { ...btcCard, props: { ...btcCard.props, html: '<img onerror=x>' } },
      0,
    );
    expect(slot).toMatchObject({ kind: 'invalid', reason: 'INVALID_PROPS' });
  });

  it('rejects out-of-range or wrongly typed props', () => {
    const bad = [
      { id: 'a', component: 'order-book', props: { symbol: 'DOGEUSDT', depth: 5 } },
      { id: 'b', component: 'order-book', props: { symbol: 'BTCUSDT', depth: 1000 } },
      { id: 'c', component: 'trade-table', props: { symbol: 'BTCUSDT', limit: '10' } },
      {
        id: 'd',
        component: 'metric-card',
        props: { title: 'x', symbol: 'BTCUSDT', field: 'spread' },
      },
      { id: 'e', component: 'chart' },
    ];
    for (const [i, raw] of bad.entries()) {
      expect(parseWidget(raw, i)).toMatchObject({ kind: 'invalid', reason: 'INVALID_PROPS' });
    }
  });

  it('a widget that is not an object gets a positional id', () => {
    expect(parseWidget('hello', 3)).toMatchObject({
      kind: 'invalid',
      id: '#3',
      reason: 'NOT_AN_OBJECT',
    });
    expect(parseWidget(null, 0)).toMatchObject({ reason: 'NOT_AN_OBJECT' });
  });

  it('rejects the whole layout when the envelope is wrong', () => {
    expect(parseLayout(null).ok).toBe(false);
    expect(parseLayout({ ...doc([]), version: 2 }).ok).toBe(false);
    expect(parseLayout({ ...doc([]), variant: 'admin' }).ok).toBe(false);
    expect(parseLayout(doc(Array.from({ length: 21 }, () => btcCard))).ok).toBe(false);
  });
});
