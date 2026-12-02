/**
 * Lesson 12: the pagination cursor, a bookmark for "where the previous page ended".
 *
 *   keyset cursor  { t: "2026-12-02T10:00:00.123Z", id: "9f…" }  the LAST row of the page
 *   offset cursor  { o: 150 }                                     demo only (see service)
 *
 * On the wire it is base64url(JSON): OPAQUE to the client. The client must not build or
 * read it, so the server can change its content later (add a field, change the sort) without
 * breaking anyone. Opaque is not secret: anyone can decode base64. Nothing private goes in.
 *
 * Decoding is input validation: the cursor comes from the client, so it is untrusted.
 * Any malformed cursor → null → 400 Bad Request. Never a 500, never a silent first page.
 */
export type Cursor =
  { kind: 'key'; createdAt: Date; id: string } | { kind: 'offset'; offset: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function encodeCursor(cursor: Cursor): string {
  const body =
    cursor.kind === 'key'
      ? { t: cursor.createdAt.toISOString(), id: cursor.id }
      : { o: cursor.offset };
  return Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
}

export function decodeCursor(value: string): Cursor | null {
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;

  if ('o' in record) {
    const offset = record.o;
    return typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0
      ? { kind: 'offset', offset }
      : null;
  }
  const { t, id } = record;
  if (typeof t !== 'string' || typeof id !== 'string' || !UUID.test(id)) return null;
  const createdAt = new Date(t);
  // Round-trip check: rejects "2026-13-45", "yesterday", and any non-canonical form.
  if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== t) return null;
  return { kind: 'key', createdAt, id };
}
