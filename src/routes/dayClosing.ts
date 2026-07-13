import { Router, Response } from 'express';
import { db } from '../db/index.js';
import { dayClosings } from '../db/schema.js';
import { eq } from 'drizzle-orm';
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
    res.json({
      dayClosing: {
        ...dc,
        remainingCash: Number(dc.remainingCash),
        todaysCashUsed: Number(dc.todaysCashUsed),
        todaysCashCollection: Number(dc.todaysCashCollection),
        dhandaAmount: Number(dc.dhandaAmount),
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
    } = req.body as {
      businessDate?: string;
      remainingCash?: number;
      qrCollections?: Array<{ qrAccountId: string; amount: number }>;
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
      userId,
    });

    res.status(201).json({ dayClosing: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    const status = msg.includes('already closed') ? 409 : 500;
    res.status(status).json({ error: msg });
  }
});
