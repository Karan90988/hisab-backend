import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db/index.js';
import { bankAccounts, qrAccounts, users, cashConfig } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { requireAuth, requireAdmin, AuthRequest } from '../middleware/auth.js';

export const settingsRouter = Router();

settingsRouter.use(requireAuth);

// ─── Banks ────────────────────────────────────────────────────────────────────

// GET /api/settings/banks
settingsRouter.get('/banks', async (_req: AuthRequest, res: Response) => {
  try {
    const banks = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.isActive, true))
      .orderBy(bankAccounts.sortOrder);
    res.json({
      banks: banks.map((b) => ({
        ...b,
        openingBalance: Number(b.openingBalance),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// POST /api/settings/banks
settingsRouter.post('/banks', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, openingBalance } = req.body as {
      name?: string;
      openingBalance?: number;
    };

    if (!name) {
      res.status(400).json({ error: 'name is required' });
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const [bank] = await db
      .insert(bankAccounts)
      .values({
        name,
        openingBalance: String(openingBalance ?? 0),
        openingDate: today,
      })
      .returning();

    res.status(201).json({ bank: { ...bank, openingBalance: Number(bank.openingBalance) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// PUT /api/settings/banks/:id
settingsRouter.put('/banks/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { name, isActive, sortOrder, openingBalance } = req.body as {
      name?: string;
      isActive?: boolean;
      sortOrder?: number;
      openingBalance?: number;
    };

    const existing = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.id, id))
      .limit(1);
    if (!existing.length) {
      res.status(404).json({ error: 'Bank not found' });
      return;
    }

    const updateData: Partial<typeof bankAccounts.$inferInsert> = {};
    if (name !== undefined) updateData.name = name;
    if (isActive !== undefined) updateData.isActive = isActive;
    if (sortOrder !== undefined) updateData.sortOrder = sortOrder;
    if (openingBalance !== undefined) {
      updateData.openingBalance = String(openingBalance);
      // Reset openingDate to today so past ledger entries don't offset the new balance
      updateData.openingDate = new Date().toISOString().slice(0, 10);
    }

    const [updated] = await db
      .update(bankAccounts)
      .set(updateData)
      .where(eq(bankAccounts.id, id))
      .returning();

    res.json({ bank: { ...updated, openingBalance: Number(updated.openingBalance) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// ─── QR Accounts ─────────────────────────────────────────────────────────────

// GET /api/settings/qr
settingsRouter.get('/qr', async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        id: qrAccounts.id,
        name: qrAccounts.name,
        bankAccountId: qrAccounts.bankAccountId,
        bankName: bankAccounts.name,
        settlementHour: qrAccounts.settlementHour,
        isActive: qrAccounts.isActive,
        createdAt: qrAccounts.createdAt,
      })
      .from(qrAccounts)
      .leftJoin(bankAccounts, eq(qrAccounts.bankAccountId, bankAccounts.id))
      .where(eq(qrAccounts.isActive, true));

    res.json({ qrAccounts: rows });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// POST /api/settings/qr
settingsRouter.post('/qr', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, bankAccountId, settlementHour } = req.body as {
      name?: string;
      bankAccountId?: string;
      settlementHour?: number;
    };

    if (!name || !bankAccountId) {
      res.status(400).json({ error: 'name and bankAccountId are required' });
      return;
    }

    // Verify bank exists
    const bank = await db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.id, bankAccountId))
      .limit(1);
    if (!bank.length) {
      res.status(400).json({ error: 'Bank account not found' });
      return;
    }

    const [qr] = await db
      .insert(qrAccounts)
      .values({
        name,
        bankAccountId,
        settlementHour: settlementHour ?? 2,
      })
      .returning();

    res.status(201).json({ qrAccount: qr });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// PUT /api/settings/qr/:id
settingsRouter.put('/qr/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { name, bankAccountId, settlementHour, isActive } = req.body as {
      name?: string;
      bankAccountId?: string;
      settlementHour?: number;
      isActive?: boolean;
    };

    const existing = await db
      .select()
      .from(qrAccounts)
      .where(eq(qrAccounts.id, id))
      .limit(1);
    if (!existing.length) {
      res.status(404).json({ error: 'QR account not found' });
      return;
    }

    const updateData: Partial<typeof qrAccounts.$inferInsert> = {};
    if (name !== undefined) updateData.name = name;
    if (bankAccountId !== undefined) updateData.bankAccountId = bankAccountId;
    if (settlementHour !== undefined) updateData.settlementHour = settlementHour;
    if (isActive !== undefined) updateData.isActive = isActive;

    const [updated] = await db
      .update(qrAccounts)
      .set(updateData)
      .where(eq(qrAccounts.id, id))
      .returning();

    res.json({ qrAccount: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// ─── Users ────────────────────────────────────────────────────────────────────

// GET /api/settings/users
settingsRouter.get('/users', async (_req: AuthRequest, res: Response) => {
  try {
    const allUsers = await db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users);
    res.json({ users: allUsers });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// POST /api/settings/users
settingsRouter.post('/users', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { name, pin, role } = req.body as {
      name?: string;
      pin?: string;
      role?: 'ADMIN' | 'MEMBER';
    };

    if (!name || !pin) {
      res.status(400).json({ error: 'name and pin are required' });
      return;
    }

    const pinHash = await bcrypt.hash(pin, 10);
    const [newUser] = await db
      .insert(users)
      .values({ name, pinHash, role: role ?? 'MEMBER' })
      .returning();

    const { pinHash: _ph, ...sanitized } = newUser;
    res.status(201).json({ user: sanitized });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// ─── Cash Config ──────────────────────────────────────────────────────────────

// GET /api/settings/cash-config
settingsRouter.get('/cash-config', async (_req: AuthRequest, res: Response) => {
  try {
    const config = await db
      .select()
      .from(cashConfig)
      .where(eq(cashConfig.id, 'singleton'))
      .limit(1);

    if (!config.length) {
      res.status(404).json({ error: 'Cash config not initialized' });
      return;
    }

    res.json({
      cashConfig: {
        ...config[0],
        openingBalance: Number(config[0].openingBalance),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

// PUT /api/settings/cash-config
settingsRouter.put('/cash-config', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { openingBalance } = req.body as { openingBalance?: number };

    if (openingBalance == null) {
      res.status(400).json({ error: 'openingBalance is required' });
      return;
    }

    const existing = await db
      .select()
      .from(cashConfig)
      .where(eq(cashConfig.id, 'singleton'))
      .limit(1);

    if (!existing.length) {
      res.status(404).json({ error: 'Cash config not initialized' });
      return;
    }

    const [updated] = await db
      .update(cashConfig)
      .set({
        openingBalance: String(openingBalance),
        openingDate: new Date().toISOString().slice(0, 10),
        updatedAt: new Date(),
      })
      .where(eq(cashConfig.id, 'singleton'))
      .returning();

    res.json({
      cashConfig: {
        ...updated,
        openingBalance: Number(updated.openingBalance),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});
