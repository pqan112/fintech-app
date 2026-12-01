import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { MarketSymbolSchema, SYMBOLS, type MarketSnapshotResponse } from '@fintech/shared';
import { MarketEventPublisher } from './market-event-publisher.js';

/**
 * Lesson 06: GET /api/market/snapshot?symbol=BTCUSDT
 *
 * The full state of one market stream, from memory (MarketStream's last-value cache), plus
 * the seq it is valid up to and the server epoch. No database: market state changes up to
 * 1000x/s and is rebuilt by the simulator after a restart, so there is nothing to persist.
 */
@Controller('market')
export class MarketSnapshotController {
  constructor(private readonly publisher: MarketEventPublisher) {}

  @Get('snapshot')
  snapshot(@Query('symbol') symbol: unknown): MarketSnapshotResponse {
    // Query strings are untrusted input too: validate at the boundary, like WS frames.
    const parsed = MarketSymbolSchema.safeParse(symbol);
    if (!parsed.success) {
      throw new BadRequestException(`symbol must be one of ${SYMBOLS.join(', ')}`);
    }
    return this.publisher.snapshot(parsed.data);
  }
}
