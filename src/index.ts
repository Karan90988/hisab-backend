import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { authRouter } from './routes/auth.js';
import { transactionsRouter } from './routes/transactions.js';
import { balancesRouter } from './routes/balances.js';
import { analysisRouter } from './routes/analysis.js';
import { dayClosingRouter } from './routes/dayClosing.js';
import { settingsRouter } from './routes/settings.js';
import { cronRouter } from './routes/cron.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();

// ─── Middleware ───────────────────────────────────────────────────────────────

app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN ?? '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '1mb' }));

// ─── Health ───────────────────────────────────────────────────────────────────

app.get('/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/api/auth', authRouter);
app.use('/api/transactions', transactionsRouter);
app.use('/api/balances', balancesRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/day-closing', dayClosingRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/cron', cronRouter);

// ─── Error Handler ────────────────────────────────────────────────────────────

app.use(errorHandler);

// ─── Local Dev Server ─────────────────────────────────────────────────────────
// Vercel sets process.env.VERCEL=1 — skip listen() there (Vercel handles it).

if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, () => {
    console.log(`Hisab API running on port ${PORT} (${process.env.NODE_ENV ?? 'development'})`);
  });
}

export default app;
