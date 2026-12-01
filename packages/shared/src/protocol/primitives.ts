import { z } from 'zod';
import { SYMBOLS } from '../market.js';

/**
 * Building blocks reused by every message schema.
 *
 * Money and prices are decimal STRINGS ("90001.23"), never JSON numbers:
 * a number is an IEEE-754 float, so 0.1 + 0.2 !== 0.3. The schema rejects numbers
 * outright, so a float can never sneak into the protocol.
 */
export const DecimalStringSchema = z
  .string()
  .regex(/^(0|[1-9]\d*)(\.\d+)?$/, 'expected a non-negative decimal string, e.g. "90001.23"');

export const MarketSymbolSchema = z.enum(SYMBOLS);

/** ISO-8601 UTC, exactly what Date.prototype.toISOString() produces. */
export const IsoTimestampSchema = z.iso.datetime();

/** Client-chosen id that the server copies into its reply, so a reply can be matched to its command. */
export const RequestIdSchema = z.string().min(1).max(64);

export const TradeSideSchema = z.enum(['BUY', 'SELL']);
