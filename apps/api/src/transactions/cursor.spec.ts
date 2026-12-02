import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, type Cursor } from './cursor.js';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

describe('cursor (Lesson 12)', () => {
  it('round-trips a keyset cursor (ms precision kept)', () => {
    const cursor: Cursor = {
      kind: 'key',
      createdAt: new Date('2026-12-02T10:00:00.123Z'),
      id: '9f1c2d3e-0000-4000-8000-00000000abcd',
    };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it('round-trips an offset cursor', () => {
    expect(decodeCursor(encodeCursor({ kind: 'offset', offset: 150 }))).toEqual({
      kind: 'offset',
      offset: 150,
    });
  });

  it('is URL-safe (no + / =)', () => {
    const s = encodeCursor({
      kind: 'key',
      createdAt: new Date('2026-12-02T10:00:00.000Z'),
      id: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
    });
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['not base64 json', 'hello'],
    ['json array', b64('[1,2]')],
    ['json null', b64('null')],
    ['negative offset', b64('{"o":-1}')],
    ['float offset', b64('{"o":1.5}')],
    ['string offset', b64('{"o":"10"}')],
    ['missing id', b64('{"t":"2026-12-02T10:00:00.000Z"}')],
    ['id not a uuid', b64('{"t":"2026-12-02T10:00:00.000Z","id":"1 OR 1=1"}')],
    [
      'impossible date',
      b64('{"t":"2026-13-45T10:00:00.000Z","id":"9f1c2d3e-0000-4000-8000-00000000abcd"}'),
    ],
    ['non-canonical date', b64('{"t":"2026-12-02","id":"9f1c2d3e-0000-4000-8000-00000000abcd"}')],
  ])('rejects %s', (_label, value) => {
    expect(decodeCursor(value)).toBeNull();
  });
});
