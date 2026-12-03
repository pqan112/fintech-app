import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  SYMBOLS,
  type MarketSnapshotResponse,
  type MarketSymbol,
  type ResyncReply,
} from '@fintech/shared';
import {
  MARKET_DATA_PROVIDER,
  type MarketDataProvider,
  type MarketEvent,
} from '../market/market-data-provider.js';
import type { ClientConnection } from './client-connection.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketStream } from './market-stream.js';

/**
 * Frames kept per symbol for replay. At 1000 msg/s over 3 symbols (~333/s each) that is
 * about 6 s of history: a short drop is replayed, a long one falls back to a REST snapshot.
 */
export const REPLAY_BUFFER_SIZE = 2000;

/**
 * The bridge: provider events in, frames to SUBSCRIBED connections out.
 *
 *   MarketDataProvider ──event──► publisher ──► MarketStream (seq, buffer, cache)
 *                                     └──frame──► registry.publishMarket(symbol)
 *                                                 = io.to(symbol).emit('event', frame)
 *
 * Neither side knows the other: the provider does not know sockets exist, the gateway
 * does not know where prices come from.
 *
 * Lesson 05: the publisher, not the connection, numbers market events. One seq per symbol,
 * shared by all clients. Socket.IO encodes a room broadcast once for all its members.
 */
@Injectable()
export class MarketEventPublisher implements OnModuleInit, OnModuleDestroy {
  /**
   * New on every server start. Market seq restarts at 1 then, so a client that kept
   * "last seq 5000" from the previous process must reset instead of ignoring seq 1..5000
   * as duplicates. Sent in WELCOME.
   */
  readonly epoch = randomUUID();
  private readonly streams = new Map<MarketSymbol, MarketStream>(
    SYMBOLS.map((symbol) => [symbol, new MarketStream(symbol, REPLAY_BUFFER_SIZE)]),
  );
  private unsubscribe: (() => void) | undefined;

  constructor(
    @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
    private readonly registry: ConnectionRegistry,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.provider.onEvent((event) => this.publish(event));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  publish(event: MarketEvent): void {
    const frame = this.stream(event.payload.symbol).append(event);
    this.registry.publishMarket(event.payload.symbol, frame);
  }

  /**
   * Answers RESYNC: re-sends the missed frames on this socket, then returns the ack's data.
   * Runs synchronously, so no live frame can slip in between the replayed frames and the
   * answer, and Socket.IO delivers packets of one socket in order: the client has applied
   * the replay before its emitWithAck resolves.
   *
   * Lesson 06: when the frames are gone, the answer is 'unavailable' and the client fetches
   * GET /api/market/snapshot.
   */
  resync(connection: ClientConnection, symbol: MarketSymbol, fromSeq: number): ResyncReply {
    const stream = this.stream(symbol);
    const frames = stream.replayFrom(fromSeq);
    if (frames) {
      for (const frame of frames) connection.sendFrame(frame);
      return { status: 'replayed', symbol, fromSeq, toSeq: stream.lastSeq };
    }
    return {
      status: 'unavailable',
      symbol,
      oldestSeq: stream.oldestSeq,
      lastSeq: stream.lastSeq,
    };
  }

  /** Lesson 06: backs GET /api/market/snapshot. Synchronous, so quote, book and seq match. */
  snapshot(symbol: MarketSymbol): MarketSnapshotResponse {
    return { epoch: this.epoch, symbol, ...this.stream(symbol).snapshot() };
  }

  private stream(symbol: MarketSymbol): MarketStream {
    const stream = this.streams.get(symbol);
    if (!stream) throw new Error(`no stream for ${symbol}`); // unreachable: SYMBOLS is closed
    return stream;
  }
}
