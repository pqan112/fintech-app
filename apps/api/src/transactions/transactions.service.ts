import { Injectable } from '@nestjs/common';
import type { PaginationMode, TransactionsPage } from '@fintech/shared';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { encodeCursor, type Cursor } from './cursor.js';
import { toTransactionDto } from './transaction-mapper.js';

export interface ListTransactions {
  limit: number;
  /** null = first page (the newest rows). */
  cursor: Cursor | null;
  /** Only used for the first page. Later pages follow the kind of their cursor. */
  mode: PaginationMode;
}

/**
 * Lesson 12: transaction history, one page at a time, newest first.
 *
 * KEYSET ("cursor") pagination, the real one:
 *
 *   SELECT * FROM transactions
 *   WHERE created_at < $t OR (created_at = $t AND id < $id)   -- "after the bookmark"
 *   ORDER BY created_at DESC, id DESC
 *   LIMIT limit + 1
 *
 *   - The WHERE names a POSITION in the sort order, not a row number. Rows inserted at the top
 *     (new fills) do not move that position: the next page is exactly the rows after it.
 *   - The index (created_at DESC, id DESC) lets Postgres jump to the bookmark: page 1000 costs
 *     the same as page 1.
 *   - LIMIT limit + 1: one extra row answers "is there more?" without a COUNT(*) of the table.
 *
 * OFFSET pagination, kept only as a demo of the classic bug (mode=offset):
 *
 *   ... ORDER BY created_at DESC, id DESC LIMIT limit + 1 OFFSET $o
 *
 *   OFFSET counts rows from the CURRENT top. 3 new fills between page 1 and page 2 push
 *   everything down by 3, so page 2 starts with the last 3 rows of page 1 again (duplicates).
 *   (A deleted row would do the opposite: one row skipped, never shown.) And OFFSET 100000
 *   makes Postgres read and throw away 100 000 rows: deep pages get slower and slower.
 */
@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list({ limit, cursor, mode }: ListTransactions): Promise<TransactionsPage> {
    const offsetMode = cursor ? cursor.kind === 'offset' : mode === 'offset';
    const skip = cursor?.kind === 'offset' ? cursor.offset : 0;
    const where: Prisma.TransactionWhereInput =
      cursor?.kind === 'key'
        ? {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
        : {};

    const [rows, last] = await this.prisma.$transaction(
      [
        this.prisma.transaction.findMany({
          where,
          // The tie-breaker is not optional: with createdAt alone, rows of the same ms have
          // no defined order, and "rows after (t, id)" would not be well defined.
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit + 1,
          ...(offsetMode ? { skip } : {}),
        }),
        this.prisma.transaction.aggregate({ _max: { seq: true } }),
      ],
      // Same reason as the orders snapshot: rows and seq must describe the same moment.
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = page.at(-1);
    let nextCursor: string | null = null;
    if (hasMore && lastRow) {
      nextCursor = encodeCursor(
        offsetMode
          ? { kind: 'offset', offset: skip + limit }
          : { kind: 'key', createdAt: lastRow.createdAt, id: lastRow.id },
      );
    }
    return {
      data: page.map(toTransactionDto),
      nextCursor,
      hasMore,
      seq: Number(last._max.seq ?? 0n),
    };
  }
}
