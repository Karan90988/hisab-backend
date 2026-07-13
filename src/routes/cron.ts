import { Router, Request, Response } from 'express';
import { SettlementService } from '../services/SettlementService.js';

export const cronRouter = Router();

const settlementService = new SettlementService();

// POST /api/cron/settle
// Called by Vercel Cron at 20:30 UTC (2:00 AM IST) daily.
// Vercel automatically sends Authorization: Bearer <CRON_SECRET>.
cronRouter.post('/settle', async (req: Request, res: Response) => {
  const authHeader = req.headers['authorization'];
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  try {
    const count = await settlementService.settlePendingQR();
    console.log(`[cron] Settled ${count} pending QR settlement(s)`);
    res.json({ ok: true, settled: count });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[cron] Settlement error:', msg);
    res.status(500).json({ error: msg });
  }
});
