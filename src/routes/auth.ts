import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../db/index.js';
import { users, cashConfig } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { requireAuth, requireAdmin, AuthRequest } from '../middleware/auth.js';
import { CashService } from '../services/CashService.js';

export const authRouter = Router();

const cashService = new CashService();

function signToken(payload: { id: string; name: string; role: string }): string {
  return jwt.sign(payload, process.env.JWT_SECRET!, { expiresIn: '30d' });
}

function sanitizeUser(user: typeof users.$inferSelect) {
  const { pinHash: _pinHash, ...rest } = user;
  return rest;
}

// GET /api/auth/has-users  (public — used by app to decide setup vs login)
authRouter.get('/has-users', async (_req: Request, res: Response) => {
  try {
    const existing = await db.select({ id: users.id }).from(users).limit(1);
    res.json({ hasUsers: existing.length > 0 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// POST /api/auth/setup-initial
// Each device calls this on first install — multiple users (family members) are allowed.
authRouter.post('/setup-initial', async (req: Request, res: Response) => {
  try {
    const { name, pin } = req.body as { name?: string; pin?: string };

    if (!name || !pin) {
      res.status(400).json({ error: 'name and pin are required' });
      return;
    }

    const pinHash = await bcrypt.hash(pin, 10);

    const [newUser] = await db
      .insert(users)
      .values({ name, pinHash, role: 'ADMIN' })
      .returning();

    // Initialize cash config only if it hasn't been set up yet (first-ever device)
    const existingConfig = await db
      .select({ id: cashConfig.id })
      .from(cashConfig)
      .where(eq(cashConfig.id, 'singleton'))
      .limit(1);
    if (!existingConfig.length) {
      const today = new Date().toISOString().slice(0, 10);
      await cashService.initializeConfig(0, today);
    }

    const token = signToken({ id: newUser.id, name: newUser.name, role: newUser.role });

    res.status(201).json({ token, user: sanitizeUser(newUser) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// POST /api/auth/login
authRouter.post('/login', async (req: Request, res: Response) => {
  try {
    const { userId, pin } = req.body as { userId?: string; pin?: string };

    if (!userId || !pin) {
      res.status(400).json({ error: 'userId and pin are required' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!found.length || !found[0].isActive) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const user = found[0];
    const valid = await bcrypt.compare(pin, user.pinHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const token = signToken({ id: user.id, name: user.name, role: user.role });
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// GET /api/auth/users  (public — login screen needs this before the user is authenticated)
authRouter.get('/users', async (_req: Request, res: Response) => {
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
      .from(users)
      .where(eq(users.isActive, true));

    res.json({ users: allUsers });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// POST /api/auth/users
authRouter.post(
  '/users',
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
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

      res.status(201).json({ user: sanitizeUser(newUser) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      res.status(500).json({ error: msg });
    }
  }
);

// PUT /api/auth/users/:id  (update name)
authRouter.put('/users/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { name } = req.body as { name?: string };

    if (!name || !name.trim()) {
      res.status(400).json({ error: 'name is required' });
      return;
    }

    if (req.user?.id !== id) {
      res.status(403).json({ error: 'You can only update your own profile' });
      return;
    }

    const [updated] = await db
      .update(users)
      .set({ name: name.trim(), updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// PUT /api/auth/users/:id/pin
authRouter.put('/users/:id/pin', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const { currentPin, newPin } = req.body as { currentPin?: string; newPin?: string };

    if (!currentPin || !newPin) {
      res.status(400).json({ error: 'currentPin and newPin are required' });
      return;
    }

    // Users can only change their own PIN unless admin
    if (req.user?.id !== id && req.user?.role !== 'ADMIN') {
      res.status(403).json({ error: 'Cannot change another user\'s PIN' });
      return;
    }

    const found = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!found.length) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const valid = await bcrypt.compare(currentPin, found[0].pinHash);
    if (!valid) {
      res.status(401).json({ error: 'Current PIN is incorrect' });
      return;
    }

    const newPinHash = await bcrypt.hash(newPin, 10);
    await db
      .update(users)
      .set({ pinHash: newPinHash, updatedAt: new Date() })
      .where(eq(users.id, id));

    res.json({ message: 'PIN updated successfully' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});
