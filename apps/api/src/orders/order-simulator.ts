import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SYMBOLS, type MarketSymbol, type Order } from '@fintech/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { MarketDataProvider } from '../market/market-data-provider.js';
import type { NewOrder, OrderChange } from './orders.service.js';

/** The part of OrdersService the simulator uses (so tests can pass an in-memory fake). */
export interface OrderWriter {
  openOrders(): Promise<Order[]>;
  createOrder(input: NewOrder): Promise<OrderChange | null>;
  fill(id: string, quantity: string): Promise<OrderChange | null>;
  cancel(id: string): Promise<OrderChange | null>;
}

export interface OrderSimulatorOptions {
  random?: () => number;
  /** Pause between two steps. Slow on purpose: orders are rare compared to market data. */
  intervalMs?: number;
}

export const ORDER_SIMULATOR_INTERVAL_MS = 1500;
/** Below this many open orders the simulator always creates one. */
export const MIN_OPEN_ORDERS = 3;
/** At this many it never creates one. */
export const MAX_OPEN_ORDERS = 8;
/** Quantities are whole multiples of this "lot". */
const LOT = '0.001';

/**
 * Lesson 06: a fake "user" (plus a fake exchange) that places, fills and cancels orders, so
 * the orders stream has something to show. Every action goes through OrdersService, i.e.
 * into Postgres first, onto the WebSocket second.
 *
 * Loop = setTimeout AFTER each step finishes, not setInterval: a slow database can never
 * make two steps overlap.
 *
 * Plain class (no @Injectable): OrdersModule builds it with useFactory, like the market mock.
 */
export class OrderSimulator implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderSimulator.name);
  private readonly lastPrice = new Map<MarketSymbol, string>();
  private readonly random: () => number;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;
  private offMarket: (() => void) | undefined;

  constructor(
    private readonly orders: OrderWriter,
    private readonly market: MarketDataProvider,
    options: OrderSimulatorOptions = {},
  ) {
    this.random = options.random ?? Math.random;
    this.intervalMs = options.intervalMs ?? ORDER_SIMULATOR_INTERVAL_MS;
  }

  onModuleInit(): void {
    // Limit prices are placed near the current market price.
    this.offMarket = this.market.onEvent((event) => {
      if (event.type === 'PRICE_UPDATE')
        this.lastPrice.set(event.payload.symbol, event.payload.price);
    });
    this.schedule();
  }

  /** Waits for a step in flight: it must not query a database that is being closed. */
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    this.offMarket?.();
    await this.running;
  }

  /** One action. Public for tests. */
  async step(): Promise<OrderChange | null> {
    const open = await this.orders.openOrders();
    const create =
      open.length < MIN_OPEN_ORDERS || (open.length < MAX_OPEN_ORDERS && this.random() < 0.35);
    if (create) return this.createOrder();
    const order = open[Math.floor(this.random() * open.length)]!;
    if (this.random() < 0.75) return this.orders.fill(order.id, this.fillQuantity(order));
    return this.orders.cancel(order.id);
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.step()
        .then(() => undefined)
        .catch((err: unknown) => {
          // Database down: log and keep trying. The market stream is not affected.
          this.logger.warn(`step failed: ${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => this.schedule());
    }, this.intervalMs);
  }

  private createOrder(): Promise<OrderChange | null> {
    const known = SYMBOLS.filter((s) => this.lastPrice.has(s));
    if (known.length === 0) return Promise.resolve(null); // no price seen yet
    const symbol = known[Math.floor(this.random() * known.length)]!;
    const side = this.random() < 0.5 ? 'BUY' : 'SELL';
    // Within ±0.1 % of the market price, 2 decimals. Decimal maths, never float.
    const offset = new Prisma.Decimal(this.random()).minus(0.5).times('0.002');
    const price = new Prisma.Decimal(this.lastPrice.get(symbol)!)
      .times(offset.plus(1))
      .toDecimalPlaces(2);
    const lots = 1 + Math.floor(this.random() * 500);
    const quantity = new Prisma.Decimal(LOT).times(lots);
    return this.orders.createOrder({
      symbol,
      side,
      price: price.toFixed(),
      quantity: quantity.toFixed(),
    });
  }

  /** Between 30 % and 100 % of what is left, in whole lots, at least one lot. */
  private fillQuantity(order: Order): string {
    const remaining = new Prisma.Decimal(order.quantity).minus(order.filledQuantity);
    const share = remaining.times(0.3 + 0.7 * this.random());
    const lots = Prisma.Decimal.max(1, share.dividedToIntegerBy(LOT));
    return lots.times(LOT).toFixed();
  }
}
