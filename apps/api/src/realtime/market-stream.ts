import {
  marketStream,
  type MarketStreamEvent,
  type MarketSymbol,
  type OrderBookUpdate,
  type PriceUpdate,
} from '@fintech/shared';
import type { MarketEvent } from '../market/market-data-provider.js';
import { RingBuffer } from './ring-buffer.js';

export interface StreamSnapshot {
  /** The snapshot contains everything up to and including this seq (0 = nothing yet). */
  seq: number;
  quote: PriceUpdate | null;
  book: OrderBookUpdate | null;
}

/**
 * Lesson 05: the server side of ONE market stream ("market:BTCUSDT").
 *
 *   append(event) ─► seq + 1 ─► envelope built ONCE ─► ring buffer ─► returned frame
 *                                                    └────► last-value cache (quote, book)
 *
 * - seq is global for the symbol: every subscriber sees the same number for the same event.
 *   That is what makes replay possible across sockets (a per-connection seq dies with the socket).
 * - The buffer stores the frame object (Socket.IO encodes it), so a replayed frame is identical
 *   to the original: same seq, same timestamp, same payload.
 * - No sockets here: the publisher decides who receives the frame.
 */
export class MarketStream {
  private seq = 0;
  private readonly buffer: RingBuffer<MarketStreamEvent>;
  private quote: PriceUpdate | null = null;
  private book: OrderBookUpdate | null = null;

  constructor(
    readonly symbol: MarketSymbol,
    capacity: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.buffer = new RingBuffer(capacity);
  }

  /** Seq of the newest frame (0 = nothing published yet). */
  get lastSeq(): number {
    return this.seq;
  }

  /** Seq of the oldest frame still in the buffer (lastSeq + 1 when the buffer is empty). */
  get oldestSeq(): number {
    return this.seq - this.buffer.size + 1;
  }

  /** Numbers the event, remembers it, returns the frame to send. */
  append(event: MarketEvent): MarketStreamEvent {
    this.seq += 1;
    const frame = {
      type: event.type,
      stream: marketStream(this.symbol),
      seq: this.seq,
      timestamp: this.now().toISOString(),
      payload: event.payload,
    } as MarketStreamEvent;
    this.buffer.push(frame);
    if (event.type === 'PRICE_UPDATE') this.quote = event.payload;
    else if (event.type === 'ORDER_BOOK_UPDATE') this.book = event.payload;
    return frame;
  }

  /**
   * Frames with seq >= fromSeq, or null when a replay cannot be complete:
   * - fromSeq < oldestSeq: some of them were already overwritten (client was away too long);
   * - fromSeq > lastSeq + 1: the client talks about seq we never sent (another epoch, or a bug).
   * Returning a PARTIAL replay would be worse than none: the client would believe it is whole.
   */
  replayFrom(fromSeq: number): MarketStreamEvent[] | null {
    if (fromSeq < this.oldestSeq || fromSeq > this.seq + 1) return null;
    return this.buffer.sliceFrom(fromSeq - this.oldestSeq);
  }

  snapshot(): StreamSnapshot {
    return { seq: this.seq, quote: this.quote, book: this.book };
  }
}
