import { db } from '../db/index.js';
import {
  dayClosings,
  ledgerEntries,
  cashConfig,
  qrSettlements,
} from '../db/schema.js';
import { eq, sql, and } from 'drizzle-orm';
import { CashService } from './CashService.js';

interface QRCollection {
  qrAccountId: string;
  amount: number;
}

interface BankCollection {
  bankAccountId: string;
  amount: number;
}

interface CloseDayInput {
  businessDate: string;
  remainingCash: number;
  qrCollections: QRCollection[];
  bankCollections: BankCollection[];
  userId: string;
}

export class ClosingService {
  private cashService = new CashService();

  async closeDay(input: CloseDayInput) {
    const { businessDate, remainingCash, qrCollections, bankCollections, userId } = input;

    // Check if already closed
    const existing = await db
      .select()
      .from(dayClosings)
      .where(eq(dayClosings.businessDate, businessDate))
      .limit(1);
    if (existing.length) throw new Error('Day already closed for this date');

    // Calculate today's cash used (absolute value of negative TODAY_CASH entries)
    const cashUsedResult = await db
      .select({ total: sql<string>`COALESCE(SUM(ABS(${ledgerEntries.amount})), 0)` })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.accountType, 'TODAY_CASH'),
          eq(ledgerEntries.businessDate, businessDate),
          sql`${ledgerEntries.amount} < 0`
        )
      );

    const todaysCashUsed = Number(cashUsedResult[0].total);
    const todaysCashCollection = remainingCash + todaysCashUsed;
    const qrTotal = qrCollections.reduce((sum, q) => sum + q.amount, 0);
    const bankCollectionTotal = bankCollections.reduce((sum, b) => sum + b.amount, 0);
    const dhandaAmount = todaysCashCollection + qrTotal + bankCollectionTotal;

    // Create dayClosing record
    const [closing] = await db
      .insert(dayClosings)
      .values({
        businessDate,
        remainingCash: String(remainingCash),
        qrCollections,
        todaysCashUsed: String(todaysCashUsed),
        todaysCashCollection: String(todaysCashCollection),
        dhandaAmount: String(dhandaAmount),
        closedBy: userId,
      })
      .returning();

    // Create QR settlement pending records
    for (const qr of qrCollections) {
      if (qr.amount > 0) {
        await db.insert(qrSettlements).values({
          qrAccountId: qr.qrAccountId,
          dayClosingId: closing.id,
          businessDate,
          amount: String(qr.amount),
        });
      }
    }

    // Credit direct bank collections immediately to each bank
    for (const bc of bankCollections) {
      if (bc.amount > 0) {
        await db.insert(ledgerEntries).values({
          accountType: 'BANK',
          bankAccountId: bc.bankAccountId,
          amount: String(bc.amount),
          businessDate,
          source: 'DAY_CLOSE_ROLLOVER',
          sourceId: closing.id,
        });
      }
    }

    // Roll over today's remaining cash to reserve cash
    if (remainingCash > 0) {
      await db.insert(ledgerEntries).values({
        accountType: 'RESERVE_CASH',
        amount: String(remainingCash),
        businessDate,
        source: 'DAY_CLOSE_ROLLOVER',
        sourceId: closing.id,
      });

      // Fold all reserve cash ledger entries into openingBalance so we don't double-count.
      // getReserveCashBalance returns openingBalance + all ledger entries after openingDate,
      // which now includes the rollover entry we just created.
      const newBalance = await this.cashService.getReserveCashBalance();

      // Set openingDate to tomorrow so today's folded entries are not counted again
      const nextDay = new Date(businessDate + 'T00:00:00');
      nextDay.setDate(nextDay.getDate() + 1);
      const nextDayStr = nextDay.toISOString().slice(0, 10);

      await db
        .update(cashConfig)
        .set({
          openingBalance: String(newBalance),
          openingDate: nextDayStr,
          updatedAt: new Date(),
        })
        .where(eq(cashConfig.id, 'singleton'));
    }

    await db
      .update(dayClosings)
      .set({ cashRolledOver: true })
      .where(eq(dayClosings.id, closing.id));

    return { ...closing, todaysCashUsed, todaysCashCollection, dhandaAmount };
  }
}
