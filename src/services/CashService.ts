import { db } from '../db/index.js';
import { cashConfig, ledgerEntries } from '../db/schema.js';
import { eq, sql, and, gte } from 'drizzle-orm';

export class CashService {
  async getConfig() {
    const config = await db
      .select()
      .from(cashConfig)
      .where(eq(cashConfig.id, 'singleton'))
      .limit(1);
    if (!config.length) throw new Error('Cash config not initialized');
    return config[0];
  }

  async getReserveCashBalance(): Promise<number> {
    const config = await this.getConfig();
    const entries = await db
      .select({ total: sql<string>`COALESCE(SUM(${ledgerEntries.amount}), 0)` })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.accountType, 'RESERVE_CASH'),
          gte(ledgerEntries.businessDate, config.openingDate)
        )
      );
    return Number(config.openingBalance) + Number(entries[0].total);
  }

  async getTodayCashBalance(date: string): Promise<number> {
    const entries = await db
      .select({ total: sql<string>`COALESCE(SUM(${ledgerEntries.amount}), 0)` })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.accountType, 'TODAY_CASH'),
          eq(ledgerEntries.businessDate, date)
        )
      );
    return Number(entries[0].total);
  }

  async initializeConfig(openingBalance: number, openingDate: string) {
    await db
      .insert(cashConfig)
      .values({
        id: 'singleton',
        openingBalance: String(openingBalance),
        openingDate,
      })
      .onConflictDoUpdate({
        target: cashConfig.id,
        set: {
          openingBalance: String(openingBalance),
          openingDate,
          updatedAt: new Date(),
        },
      });
  }
}
