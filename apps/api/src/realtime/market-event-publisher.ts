import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SYMBOLS, type MarketSnapshotResponse, type MarketSymbol } from '@fintech/shared';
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
 *                                     └──frame──► registry.subscribersOf(symbol) ──► sendFrame()
 *
 * Neither side knows the other: the provider does not know sockets exist, the gateway
 * does not know where prices come from.
 *
 * Lesson 05: the publisher, not the connection, numbers market events. One seq per symbol,
 * shared by all clients, and each frame is serialised once instead of once per subscriber.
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
    for (const connection of this.registry.subscribersOf(event.payload.symbol)) {
      connection.sendFrame(frame);
    }
  }

  /**
   * Answers RESYNC. Runs synchronously, so no live frame can slip in between the replayed
   * frames and REPLAY_COMPLETE: Node handles one thing at a time.
   *
   * Lesson 06: when the frames are gone, the answer is REPLAY_UNAVAILABLE and the client
   * fetches GET /api/market/snapshot. Lesson 05 sent the snapshot itself over WS.
   */
  resync(connection: ClientConnection, symbol: MarketSymbol, fromSeq: number, requestId: string) {
    const stream = this.stream(symbol);
    const frames = stream.replayFrom(fromSeq);
    if (frames) {
      for (const frame of frames) connection.sendFrame(frame);
      connection.send('REPLAY_COMPLETE', { requestId, symbol, fromSeq, toSeq: stream.lastSeq });
      return;
    }
    connection.send('REPLAY_UNAVAILABLE', {
      requestId,
      symbol,
      oldestSeq: stream.oldestSeq,
      lastSeq: stream.lastSeq,
    });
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
