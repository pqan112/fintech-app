import { parseLayout, type LayoutVariant, type ParseLayoutResult } from '@fintech/shared';
import { getUnknownJson } from './http';

/**
 * Lesson 08: GET /api/layout. Returns the parse result instead of throwing on a bad layout:
 * a rejected layout is a normal outcome the UI handles (built-in layout), not a crash.
 * Network / HTTP errors still throw.
 */
export async function fetchLayout(
  variant: LayoutVariant,
  signal?: AbortSignal,
): Promise<ParseLayoutResult> {
  const raw = await getUnknownJson(`/api/layout?variant=${encodeURIComponent(variant)}`, signal);
  return parseLayout(raw);
}
