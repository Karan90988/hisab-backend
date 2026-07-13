import { db } from '../db/index.js';
import { qrSettlements, qrAccounts, ledgerEntries } from '../db/schema.js';
import { eq, isNull } from 'drizzle-orm';

export class SettlementService {
  async settlePendingQR(): Promise<number> {
    // Find all unsettled QR settlements joined with their QR account info
    const pending = await db
      .select({
        settlement: qrSettlements,
        qr: qrAccounts,
      })
      .from(qrSettlements)
      .leftJoin(qrAccounts, eq(qrSettlements.qrAccountId, qrAccounts.id))
      .where(isNull(qrSettlements.settledAt));

    for (const { settlement, qr } of pending) {
      if (!qr) continue;

      // Create BANK ledger entry (positive = money in to bank)
      await db.insert(ledgerEntries).values({
        accountType: 'BANK',
        bankAccountId: qr.bankAccountId,
        amount: settlement.amount,
        businessDate: settlement.businessDate,
        source: 'QR_SETTLEMENT',
        sourceId: settlement.id,
      });

      // Mark as settled
      await db
        .update(qrSettlements)
        .set({ settledAt: new Date() })
        .where(eq(qrSettlements.id, settlement.id));
    }

    return pending.length;
  }
}
