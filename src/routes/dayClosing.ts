import { Router, Response } from 'express';
import { db } from '../db/index.js';
import { dayClosings, qrAccounts, ledgerEntries, bankAccounts } from '../db/schema.js';
import { eq, inArray, and } from 'drizzle-orm';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { ClosingService } from '../services/ClosingService.js';

export const dayClosingRouter = Router();

dayClosingRouter.use(requireAuth);

const closingService = new ClosingService();

// GET /api/day-closing/:date
dayClosingRouter.get('/:date', async (req: AuthRequest, res: Response) => {
  try {
    const date = req.params['date'] as string;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'date must be in YYYY-MM-DD format' });
      return;
    }

    const result = await db
      .select()
      .from(dayClosings)
      .where(eq(dayClosings.businessDate, date))
      .limit(1);

    if (!result.length) {
      res.json({ dayClosing: null });
      return;
    }

    const dc = result[0];

    // Enrich qrCollections with QR account names
    const rawCollections = (dc.qrCollections as { qrAccountId: string; amount: number }[]) || [];
    let enrichedCollections: { qrAccountId: string; qrName: string; amount: number }[] = [];

    if (rawCollections.length > 0) {
      const ids = rawCollections.map((c) => c.qrAccountId);
      const accounts = await db
        .select({ id: qrAccounts.id, name: qrAccounts.name })
        .from(qrAccounts)
        .where(inArray(qrAccounts.id, ids));
      const nameMap = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
      enrichedCollections = rawCollections.map((c) => ({
        ...c,
        qrName: nameMap[c.qrAccountId] ?? 'QR',
      }));
    }

    // Fetch bank collections from ledger entries created at day close
    const bankLedgerRows = await db
      .select({
        bankAccountId: ledgerEntries.bankAccountId,
        amount: ledgerEntries.amount,
        bankName: bankAccounts.name,
      })
      .from(ledgerEntries)
      .leftJoin(bankAccounts, eq(ledgerEntries.bankAccountId, bankAccounts.id))
      .where(
        and(
          eq(ledgerEntries.source, 'DAY_CLOSE_ROLLOVER'),
          eq(ledgerEntries.accountType, 'BANK'),
          eq(ledgerEntries.sourceId, dc.id)
        )
      );

    const bankCollections = bankLedgerRows.map((r) => ({
      bankAccountId: r.bankAccountId,
      bankName: r.bankName ?? 'Bank',
      amount: Number(r.amount),
    }));

    res.json({
      dayClosing: {
        ...dc,
        remainingCash: Number(dc.remainingCash),
        todaysCashUsed: Number(dc.todaysCashUsed),
        todaysCashCollection: Number(dc.todaysCashCollection),
        dhandaAmount: Number(dc.dhandaAmount),
        qrCollections: enrichedCollections,
        bankCollections,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// POST /api/day-closing
dayClosingRouter.post('/', async (req: AuthRequest, res: Response) => {
  try {
    const {
      businessDate,
      remainingCash,
      qrCollections,
      bankCollections,
    } = req.body as {
      businessDate?: string;
      remainingCash?: number;
      qrCollections?: Array<{ qrAccountId: string; amount: number }>;
      bankCollections?: Array<{ bankAccountId: string; amount: number }>;
    };

    if (!businessDate || remainingCash == null || !qrCollections) {
      res.status(400).json({
        error: 'businessDate, remainingCash, and qrCollections are required',
      });
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
      res.status(400).json({ error: 'businessDate must be in YYYY-MM-DD format' });
      return;
    }

    if (remainingCash < 0) {
      res.status(400).json({ error: 'remainingCash cannot be negative' });
      return;
    }

    const userId = req.user!.id;
    const result = await closingService.closeDay({
      businessDate,
      remainingCash,
      qrCollections,
      bankCollections: bankCollections ?? [],
      userId,
    });

    res.status(201).json({ dayClosing: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    const status = msg.includes('already closed') ? 409 : 500;
    res.status(status).json({ error: msg });
  }
});
