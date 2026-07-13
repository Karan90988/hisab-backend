import { db } from '../db/index.js';
import { bankAccounts, ledgerEntries } from '../db/schema.js';
import { eq, sql, and, gte } from 'drizzle-orm';

export class BankService {
  async getBankBalance(bankId: string): Promise<number> {
    const bank = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.id, bankId))
      .limit(1);
    if (!bank.length) throw new Error('Bank not found');

    const entries = await db
      .select({ total: sql<string>`COALESCE(SUM(${ledgerEntries.amount}), 0)` })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.accountType, 'BANK'),
          eq(ledgerEntries.bankAccountId, bankId),
          gte(ledgerEntries.businessDate, bank[0].openingDate)
        )
      );
    return Number(bank[0].openingBalance) + Number(entries[0].total);
  }

  async getAllBankBalances() {
    const banks = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.isActive, true));

    return Promise.all(
      banks.map(async (bank) => ({
        id: bank.id,
        name: bank.name,
        balance: await this.getBankBalance(bank.id),
        sortOrder: bank.sortOrder,
      }))
    );
  }
}
