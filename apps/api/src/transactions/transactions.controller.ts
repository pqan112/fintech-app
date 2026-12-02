import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { TransactionsQuerySchema, type TransactionsPage } from '@fintech/shared';
import { decodeCursor } from './cursor.js';
import { TransactionsService } from './transactions.service.js';

/**
 * Lesson 12: GET /api/transactions?limit=50&cursor=...&mode=cursor|offset
 *
 * Everything in the query string is untrusted text. It is validated here, at the edge:
 * limit 1..100 (a client cannot ask for a million rows), cursor must decode. Bad input is a
 * 400 with a reason, never a 500 and never a silent fallback to page 1 (the client would
 * show page 1 twice and believe it was page 2).
 */
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  list(@Query() query: Record<string, unknown>): Promise<TransactionsPage> {
    const parsed = TransactionsQuerySchema.safeParse(query);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(
        `${issue?.path.join('.') || 'query'}: ${issue?.message ?? 'invalid'}`,
      );
    }
    const { limit, mode } = parsed.data;
    const cursor = parsed.data.cursor === undefined ? null : decodeCursor(parsed.data.cursor);
    if (parsed.data.cursor !== undefined && cursor === null) {
      throw new BadRequestException('cursor: invalid');
    }
    return this.transactions.list({ limit, cursor, mode });
  }
}
