import type { HealthResponse } from '@fintech/shared';

// REST clients live outside components (see .claude/rules/coding.md).
export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetch('/api/health', { signal });
  if (!res.ok) throw new Error(`GET /api/health failed: ${res.status}`);
  return (await res.json()) as HealthResponse;
}
