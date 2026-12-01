import type { MarketEvent, MarketDataProvider } from '../market/market-data-provider.js';
import type { Order } from '@fintech/shared';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../market/random.js';
import {
  MAX_OPEN_ORDERS,
  MIN_OPEN_ORDERS,
  OrderSimulator,
  type OrderWriter,
} from './order-simulator.js';
import type { NewOrder } from './orders.service.js';

/** In-memory OrderWriter: records calls, no database. */
function fakeWriter(open: Order[]) {
  const calls: string[] = [];
  const created: NewOrder[] = [];
  const writer: OrderWriter = {
    openOrders: async () => open,
    createOrder: async (input) => {
      calls.push('create');
      created.push(input);
      return null;
    },
    fill: async (_id, quantity) => {
      calls.push(`fill ${quantity}`);
      return null;
    },
    cancel: async () => {
      calls.push('cancel');
      return null;
    },
  };
  return { writer, calls, created };
}

function fakeMarket() {
  let listener: ((e: MarketEvent) => void) | undefined;
  const market: MarketDataProvider = {
    rate: 10,
    setRate: () => {},
    onEvent: (l) => {
      listener = l;
      return () => (listener = undefined);
    },
  };
  const price = (symbol: 'BTCUSDT', p: string) =>
    listener?.({ type: 'PRICE_UPDATE', payload: { symbol, price: p, bid: p, ask: p } });
  return { market, price };
}

function order(id: string, quantity = '1', filledQuantity = '0'): Order {
  const at = '2026-12-01T10:00:00.000Z';
  return {
    id,
    symbol: 'BTCUSDT',
    side: 'BUY',
    price: '90000',
    quantity,
    filledQuantity,
    status: 'NEW',
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
}

describe('OrderSimulator (Lesson 06)', () => {
  it('creates nothing before it has seen a market price', async () => {
    const { writer, calls } = fakeWriter([]);
    const sim = new OrderSimulator(writer, fakeMarket().market, { intervalMs: 1e9 });
    sim.onModuleInit();
    await sim.step();
    expect(calls).toEqual([]);
    await sim.onModuleDestroy();
  });

  it(`creates an order near the market price while fewer than ${MIN_OPEN_ORDERS} are open`, async () => {
    const { writer, created } = fakeWriter([order('a')]);
    const { market, price } = fakeMarket();
    const sim = new OrderSimulator(writer, market, { intervalMs: 1e9, random: seededRandom(1) });
    sim.onModuleInit();
    price('BTCUSDT', '90000.00');
    await sim.step();
    expect(created).toHaveLength(1);
    const placed = Number(created[0]!.price);
    expect(placed).toBeGreaterThanOrEqual(89910); // within ±0.1 %
    expect(placed).toBeLessThanOrEqual(90090);
    expect(created[0]!.quantity).toMatch(/^\d+(\.\d{1,3})?$/); // whole lots of 0.001
    await sim.onModuleDestroy();
  });

  it(`only fills or cancels at ${MAX_OPEN_ORDERS} open orders; fills are whole lots`, async () => {
    const open = Array.from({ length: MAX_OPEN_ORDERS }, (_, i) => order(String(i), '0.5', '0.1'));
    const { writer, calls } = fakeWriter(open);
    const { market, price } = fakeMarket();
    const sim = new OrderSimulator(writer, market, { intervalMs: 1e9, random: seededRandom(7) });
    sim.onModuleInit();
    price('BTCUSDT', '90000.00');
    for (let i = 0; i < 50; i++) await sim.step();
    expect(calls).not.toContain('create');
    expect(calls.some((c) => c === 'cancel')).toBe(true);
    for (const call of calls.filter((c) => c.startsWith('fill'))) {
      const qty = Number(call.slice(5));
      expect(qty).toBeGreaterThanOrEqual(0.001);
      expect(qty).toBeLessThanOrEqual(0.4); // never more than what is left
    }
    await sim.onModuleDestroy();
  });
});
