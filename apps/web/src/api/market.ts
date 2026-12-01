import {
  MarketSnapshotResponseSchema,
  type MarketSnapshotResponse,
  type MarketSymbol,
} from '@fintech/shared';
import { getJson } from './http';

/**
 * Lesson 06: GET /api/market/snapshot. The response is validated like a WS frame:
 * data from the network is untrusted until a schema says otherwise.
 */
export function fetchMarketSnapshot(
  symbol: MarketSymbol,
  signal?: AbortSignal,
): Promise<MarketSnapshotResponse> {
  return getJson(
    `/api/market/snapshot?symbol=${encodeURIComponent(symbol)}`,
    MarketSnapshotResponseSchema,
    signal,
  );
}
