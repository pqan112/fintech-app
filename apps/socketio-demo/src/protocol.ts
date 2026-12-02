/**
 * Lesson 13: the event contract of the Socket.IO demo.
 *
 * Socket.IO types events with two interfaces (server → client, client → server). Compare with
 * the main app (packages/shared): there, every frame is a zod-validated discriminated union
 * with { type, stream, seq, timestamp, payload }. Here the types exist ONLY at compile time:
 * Socket.IO does not validate anything that arrives. A client can emit
 * placeOrder("lol", 42) and the handler receives exactly that.
 */
export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;
export type DemoSymbol = (typeof SYMBOLS)[number];

export function isDemoSymbol(value: unknown): value is DemoSymbol {
  return typeof value === 'string' && (SYMBOLS as readonly string[]).includes(value);
}

export interface PriceTick {
  symbol: DemoSymbol;
  /** Decimal string, same rule as the main app. */
  price: string;
  /**
   * Our OWN counter per symbol. Socket.IO has no seq: without this field a client cannot tell
   * that ticks were lost. The tests use it to prove what was (not) delivered.
   */
  n: number;
}

export type SubscribeReply = { ok: true; rooms: string[] } | { ok: false; error: string };

export interface OrderRequest {
  clientOrderId: string;
  symbol: DemoSymbol;
  side: 'BUY' | 'SELL';
  price: string;
  quantity: string;
  /** When the user clicked. Lets us show how late a buffered order arrives. */
  createdAt: number;
}

export type OrderReply =
  { ok: true; clientOrderId: string; receivedAt: number } | { ok: false; error: string };

export interface ServerToClientEvents {
  price: (tick: PriceTick) => void;
}

export interface ClientToServerEvents {
  /** Join the room of one symbol. The ack is the reply (like our requestId → SUBSCRIBED). */
  subscribe: (symbol: DemoSymbol, ack: (reply: SubscribeReply) => void) => void;
  placeOrder: (order: OrderRequest, ack: (reply: OrderReply) => void) => void;
  /** Never acknowledged: shows what an ack timeout looks like. */
  slow: (ack: (reply: string) => void) => void;
}
