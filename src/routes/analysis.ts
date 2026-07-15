import { Router, Response } from 'express';
import { db } from '../db/index.js';
import { dayClosings, transactions } from '../db/schema.js';
import { eq, gte, lte, and, sql, desc } from 'drizzle-orm';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { DhandaService } from '../services/DhandaService.js';

export const analysisRouter = Router();

analysisRouter.use(requireAuth);

const dhandaService = new DhandaService();

type Period = 'today' | 'week' | 'month' | 'year';

function getDateRange(period: Period): { startDate: string; endDate: string } {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  if (period === 'today') {
    return { startDate: today, endDate: today };
  }

  if (period === 'week') {
    const start = new Date(now);
    start.setDate(now.getDate() - 6);
    return { startDate: start.toISOString().slice(0, 10), endDate: today };
  }

  if (period === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startDate: start.toISOString().slice(0, 10), endDate: today };
  }

  // year
  const start = new Date(now.getFullYear(), 0, 1);
  return { startDate: start.toISOString().slice(0, 10), endDate: today };
}

// GET /api/analysis?period=today|week|month|year  OR  ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
analysisRouter.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const { startDate: qStart, endDate: qEnd, period: qPeriod } = req.query as {
      startDate?: string;
      endDate?: string;
      period?: string;
    };

    let startDate: string;
    let endDate: string;

    if (qStart && qEnd) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(qStart) || !/^\d{4}-\d{2}-\d{2}$/.test(qEnd)) {
        res.status(400).json({ error: 'startDate and endDate must be YYYY-MM-DD' });
        return;
      }
      startDate = qStart;
      endDate = qEnd;
    } else {
      const period = (qPeriod as Period) ?? 'week';
      const validPeriods: Period[] = ['today', 'week', 'month', 'year'];
      if (!validPeriods.includes(period)) {
        res.status(400).json({ error: 'period must be one of: today, week, month, year' });
        return;
      }
      ({ startDate, endDate } = getDateRange(period));
    }

    // Fetch dhanda history (from day closings)
    const closings = await db
      .select({
        date: dayClosings.businessDate,
        dhandaAmount: dayClosings.dhandaAmount,
        cashCollection: dayClosings.todaysCashCollection,
        qrCollections: dayClosings.qrCollections,
      })
      .from(dayClosings)
      .where(
        and(
          gte(dayClosings.businessDate, startDate),
          lte(dayClosings.businessDate, endDate)
        )
      )
      .orderBy(desc(dayClosings.businessDate));

    // Purchases (ENTRY type transactions) grouped by date
    const purchaseRows = await db
      .select({
        date: transactions.businessDate,
        total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'ENTRY'),
          eq(transactions.isVoided, false),
          gte(transactions.businessDate, startDate),
          lte(transactions.businessDate, endDate)
        )
      )
      .groupBy(transactions.businessDate)
      .orderBy(desc(transactions.businessDate));

    // MONEY_GIVEN as expenses grouped by date
    const expenseRows = await db
      .select({
        date: transactions.businessDate,
        total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'MONEY_GIVEN'),
          eq(transactions.isVoided, false),
          gte(transactions.businessDate, startDate),
          lte(transactions.businessDate, endDate)
        )
      )
      .groupBy(transactions.businessDate)
      .orderBy(desc(transactions.businessDate));

    // Build response arrays
    const dhandaHistory = closings.map((c) => ({
      date: c.date,
      amount: Number(c.dhandaAmount),
    }));

    const cashCollectionHistory = closings.map((c) => ({
      date: c.date,
      amount: Number(c.cashCollection),
    }));

    const qrCollectionHistory = closings.map((c) => {
      const qrArr = (c.qrCollections as Array<{ qrAccountId: string; amount: number }>) ?? [];
      const qrTotal = qrArr.reduce((sum, q) => sum + Number(q.amount), 0);
      return { date: c.date, amount: qrTotal };
    });

    const purchasesHistory = purchaseRows.map((r) => ({
      date: r.date,
      amount: Number(r.total),
    }));

    const expensesHistory = expenseRows.map((r) => ({
      date: r.date,
      amount: Number(r.total),
    }));

    // Summary from DhandaService
    const summary = await dhandaService.getSummary(startDate, endDate);

    res.json({
      dhandaHistory,
      purchasesHistory,
      expensesHistory,
      cashCollection: cashCollectionHistory,
      qrCollection: qrCollectionHistory,
      summary: {
        totalDhanda: summary.total,
        avgDhanda: summary.avg,
        highest: summary.highest,
        lowest: summary.lowest,
        daysClosed: summary.count,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});
