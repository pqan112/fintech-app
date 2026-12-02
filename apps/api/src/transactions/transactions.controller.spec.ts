import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { encodeCursor } from './cursor.js';
import { TransactionsController } from './transactions.controller.js';
import type { TransactionsService } from './transactions.service.js';

/** No HTTP, no database: only the validation at the edge. */
function setup() {
  const list = vi.fn<TransactionsService['list']>(() =>
    Promise.resolve({ data: [], nextCursor: null, hasMore: false, seq: 0 }),
  );
  const controller = new TransactionsController({ list } as unknown as TransactionsService);
  return { controller, list };
}

describe('TransactionsController (Lesson 12)', () => {
  it('defaults: first page, limit 50, cursor mode', async () => {
    const { controller, list } = setup();
    await controller.list({});
    expect(list).toHaveBeenCalledWith({ limit: 50, cursor: null, mode: 'cursor' });
  });

  it('decodes the cursor before calling the service', async () => {
    const { controller, list } = setup();
    await controller.list({ limit: '20', cursor: encodeCursor({ kind: 'offset', offset: 40 }) });
    expect(list).toHaveBeenCalledWith({
      limit: 20,
      cursor: { kind: 'offset', offset: 40 },
      mode: 'cursor',
    });
  });

  it.each([
    [{ limit: '0' }],
    [{ limit: '1000' }],
    [{ limit: 'ten' }],
    [{ mode: 'page' }],
    [{ cursor: 'garbage' }],
    // ?cursor=a&cursor=b arrives as an array
    [{ cursor: ['a', 'b'] }],
  ])('400 for %j, service not called', (query) => {
    const { controller, list } = setup();
    expect(() => controller.list(query)).toThrow(BadRequestException);
    expect(list).not.toHaveBeenCalled();
  });
});
