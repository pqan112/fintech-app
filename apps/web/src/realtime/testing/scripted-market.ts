import type {
  MarketSnapshotResponse,
  MarketStreamEvent,
  MarketSymbol,
  PriceUpdate,
} from '@fintech/shared';

const TIMESTAMP = '2026-12-01T10:00:00.000Z';

/** Integer cents → decimal string. Money stays exact: no float division. */
function money(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/**
 * Lesson 15: the SERVER's truth for one market stream, inside a client test.
 *
 * It plays the three roles the real api plays for StreamSync:
 *   next()           → a new live frame (seq = previous + 1), like the market engine
 *   snapshot()       → GET /api/market/snapshot, the state up to lastSeq()
 *   replayFrom(seq)  → the replay buffer behind RESYNC (here: it never forgets)
 *
 * Because it keeps every frame, a test can ask "what SHOULD the client show now?"
 * (quote(), tradesAfter()) and compare with what the client DOES show.
 * Deterministic: the same random (seed) gives the same frames.
 */
export function scriptedMarket(symbol: MarketSymbol, random: () => number, epoch = 'e1') {
  const stream = `market:${symbol}` as const;
  const frames: MarketStreamEvent[] = [];
  let cents = 1_000_000; // 10000.00
  let quote: PriceUpdate | null = null;

  function nextPrice(): MarketStreamEvent {
    cents += Math.round((random() - 0.5) * 200);
    quote = { symbol, price: money(cents), bid: money(cents - 1), ask: money(cents + 1) };
    const frame: MarketStreamEvent = {
      type: 'PRICE_UPDATE',
      stream,
      seq: frames.length + 1,
      timestamp: TIMESTAMP,
      payload: quote,
    };
    frames.push(frame);
    return frame;
  }

  function nextTrade(): MarketStreamEvent {
    const seq = frames.length + 1;
    const frame: MarketStreamEvent = {
      type: 'TRADE_CREATED',
      stream,
      seq,
      timestamp: TIMESTAMP,
      payload: {
        tradeId: `t-${seq}`,
        symbol,
        price: money(cents),
        quantity: '1',
        side: random() < 0.5 ? 'BUY' : 'SELL',
      },
    };
    frames.push(frame);
    return frame;
  }

  return {
    /** Half price updates, half trades. The first frame is always a price (snapshot has a quote). */
    next: (): MarketStreamEvent => (quote === null || random() < 0.5 ? nextPrice() : nextTrade()),
    nextPrice,
    lastSeq: () => frames.length,
    quote: () => quote,
    snapshot: (): MarketSnapshotResponse => ({
      epoch,
      symbol,
      seq: frames.length,
      quote,
      book: null,
    }),
    replayFrom: (fromSeq: number) => frames.slice(fromSeq - 1),
    /** Trades the client must have counted if it started from the snapshot at `seq`. */
    tradesAfter: (seq: number) =>
      frames.filter((f) => f.seq > seq && f.type === 'TRADE_CREATED').length,
  };
}
