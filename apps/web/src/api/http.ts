/**
 * The one thing getJson needs from a schema. Every zod schema from @fintech/shared fits,
 * so the web app does not need zod as its own dependency.
 */
export interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/**
 * GET + status check + schema validation. Throws on HTTP errors and on a body that does not
 * match the contract, so callers only ever see well-typed data (or an error to retry).
 */
export async function getJson<T>(url: string, schema: Schema<T>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status}`);
  const result = schema.safeParse(await res.json());
  if (!result.success) throw new Error(`GET ${url}: response does not match the contract`);
  return result.data;
}
