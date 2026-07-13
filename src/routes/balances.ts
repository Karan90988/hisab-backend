import { Router, Response } from 'express';
import { db } from '../db/index.js';
import { qrSettlements, qrAccounts } from '../db/schema.js';
import { eq, isNull, sql } from 'drizzle-orm';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { CashService } from '../services/CashService.js';
import { BankService } from '../services/BankService.js';

export const balancesRouter = Router();

balancesRouter.use(requireAuth);

const cashService = new CashService();
const bankService = new BankService();

// GET /api/balances
balancesRouter.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const today = new Date().toISOString().slice(0, 10);

    const [reserveCash, todayCash, banks] = await Promise.all([
      cashService.getReserveCashBalance(),
      cashService.getTodayCashBalance(today),
      bankService.getAllBankBalances(),
    ]);

    // Pending QR: sum of unsettled settlements grouped by qrAccountId
    const pendingRows = await db
      .select({
        qrAccountId: qrSettlements.qrAccountId,
        qrName: qrAccounts.name,
        pendingAmount: sql<string>`COALESCE(SUM(${qrSettlements.amount}), 0)`,
      })
      .from(qrSettlements)
      .leftJoin(qrAccounts, eq(qrSettlements.qrAccountId, qrAccounts.id))
      .where(isNull(qrSettlements.settledAt))
      .groupBy(qrSettlements.qrAccountId, qrAccounts.name);

    const pendingQR = pendingRows.map((row) => ({
      id: row.qrAccountId,
      name: row.qrName,
      pendingAmount: Number(row.pendingAmount),
    }));

    res.json({
      reserveCash,
      todayCash,
      banks: banks.sort((a, b) => a.sortOrder - b.sortOrder),
      pendingQR,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});
