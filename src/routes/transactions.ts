import { Router, Response } from 'express';
import { db } from '../db/index.js';
import {
  transactions,
  ledgerEntries,
  bankAccounts,
  users,
  auditLogs,
} from '../db/schema.js';
import { eq, and, desc, sql } from 'drizzle-orm';
import { requireAuth, AuthRequest } from '../middleware/auth.js';

export const transactionsRouter = Router();

transactionsRouter.use(requireAuth);

type AccountTypeVal = 'RESERVE_CASH' | 'TODAY_CASH' | 'BANK';
type TransactionTypeVal = 'ENTRY' | 'MONEY_GIVEN' | 'MONEY_RECEIVED' | 'TRANSFER';

interface SplitInput {
  accountType: AccountTypeVal;
  bankAccountId: string | null;
  amount: number; // always positive
}

interface TransactionBody {
  type: TransactionTypeVal;
  description: string;
  amount: number;
  businessDate: string;
  personName?: string | null;
  reason?: string | null;
  splits: SplitInput[];
}

function ledgerSign(txType: TransactionTypeVal, splitAccountType: AccountTypeVal): 1 | -1 {
  if (txType === 'MONEY_RECEIVED') return 1; // money comes in
  if (txType === 'ENTRY' || txType === 'MONEY_GIVEN') return -1; // money goes out
  // TRANSFER: sign is determined by fromAccountType / toAccountType at call site
  return -1;
}

// GET /api/transactions?date=YYYY-MM-DD
transactionsRouter.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const { date } = req.query as { date?: string };
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'Query param "date" (YYYY-MM-DD) is required' });
      return;
    }

    const txs = await db
      .select({
        id: transactions.id,
        type: transactions.type,
        description: transactions.description,
        amount: transactions.amount,
        businessDate: transactions.businessDate,
        personName: transactions.personName,
        reason: transactions.reason,
        fromAccountType: transactions.fromAccountType,
        fromBankId: transactions.fromBankId,
        toAccountType: transactions.toAccountType,
        toBankId: transactions.toBankId,
        isVoided: transactions.isVoided,
        createdAt: transactions.createdAt,
        updatedAt: transactions.updatedAt,
        createdById: users.id,
        createdByName: users.name,
      })
      .from(transactions)
      .leftJoin(users, eq(transactions.createdBy, users.id))
      .where(
        and(
          eq(transactions.businessDate, date),
          eq(transactions.isVoided, false)
        )
      )
      .orderBy(desc(transactions.createdAt));

    // Fetch ledger entries for each transaction
    const result = await Promise.all(
      txs.map(async (tx) => {
        const entries = await db
          .select({
            accountType: ledgerEntries.accountType,
            bankAccountId: ledgerEntries.bankAccountId,
            amount: ledgerEntries.amount,
          })
          .from(ledgerEntries)
          .where(eq(ledgerEntries.transactionId, tx.id));

        // Get bank names for entries that have bankAccountId
        const splits = await Promise.all(
          entries.map(async (e) => {
            let bankName: string | null = null;
            if (e.bankAccountId) {
              const bank = await db
                .select({ name: bankAccounts.name })
                .from(bankAccounts)
                .where(eq(bankAccounts.id, e.bankAccountId))
                .limit(1);
              bankName = bank[0]?.name ?? null;
            }
            return {
              accountType: e.accountType,
              bankAccountId: e.bankAccountId,
              bankName,
              amount: Number(e.amount),
            };
          })
        );

        return {
          id: tx.id,
          type: tx.type,
          description: tx.description,
          amount: Number(tx.amount),
          businessDate: tx.businessDate,
          personName: tx.personName,
          reason: tx.reason,
          fromAccountType: tx.fromAccountType,
          fromBankId: tx.fromBankId,
          toAccountType: tx.toAccountType,
          toBankId: tx.toBankId,
          isVoided: tx.isVoided,
          createdAt: tx.createdAt,
          updatedAt: tx.updatedAt,
          createdBy: { id: tx.createdById, name: tx.createdByName },
          paymentSplits: splits,
        };
      })
    );

    res.json({ transactions: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// POST /api/transactions
transactionsRouter.post('/', async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body as TransactionBody;
    const {
      type,
      description,
      amount,
      businessDate,
      personName,
      reason,
      splits,
    } = body;

    if (!type || !description || amount == null || !businessDate || !splits?.length) {
      res.status(400).json({ error: 'type, description, amount, businessDate, and splits are required' });
      return;
    }

    // Validate splits sum
    const splitsTotal = splits.reduce((s, sp) => s + sp.amount, 0);
    if (Math.abs(splitsTotal - amount) > 0.01) {
      res.status(400).json({ error: `Splits sum (${splitsTotal}) must equal amount (${amount})` });
      return;
    }

    const userId = req.user!.id;

    // Create transaction
    const [tx] = await db
      .insert(transactions)
      .values({
        type,
        description,
        amount: String(amount),
        businessDate,
        personName: personName ?? null,
        reason: reason ?? null,
        createdBy: userId,
      })
      .returning();

    // Create ledger entries
    const createdEntries: Array<{
      accountType: AccountTypeVal;
      bankAccountId: string | null;
      amount: number;
    }> = [];

    if (type === 'TRANSFER') {
      // For TRANSFER, splits should have exactly 2 entries or the caller provides
      // fromAccountType/toAccountType explicitly. We treat splits[0] as the source (negative)
      // and splits[1] as the destination (positive) — or use the body fields.
      const fromAccountType =
        (body as unknown as { fromAccountType?: AccountTypeVal }).fromAccountType ??
        splits[0]?.accountType;
      const fromBankId =
        (body as unknown as { fromBankId?: string | null }).fromBankId ??
        splits[0]?.bankAccountId ?? null;
      const toAccountType =
        (body as unknown as { toAccountType?: AccountTypeVal }).toAccountType ??
        splits[1]?.accountType;
      const toBankId =
        (body as unknown as { toBankId?: string | null }).toBankId ??
        splits[1]?.bankAccountId ?? null;

      // Update transaction with transfer fields
      await db
        .update(transactions)
        .set({
          fromAccountType,
          fromBankId: fromBankId ?? null,
          toAccountType,
          toBankId: toBankId ?? null,
        })
        .where(eq(transactions.id, tx.id));

      // From account: negative (money leaves)
      await db.insert(ledgerEntries).values({
        transactionId: tx.id,
        accountType: fromAccountType as AccountTypeVal,
        bankAccountId: fromBankId,
        amount: String(-amount),
        businessDate,
        source: 'TRANSACTION',
        sourceId: tx.id,
      });
      createdEntries.push({ accountType: fromAccountType as AccountTypeVal, bankAccountId: fromBankId, amount: -amount });

      // To account: positive (money arrives)
      await db.insert(ledgerEntries).values({
        transactionId: tx.id,
        accountType: toAccountType as AccountTypeVal,
        bankAccountId: toBankId,
        amount: String(amount),
        businessDate,
        source: 'TRANSACTION',
        sourceId: tx.id,
      });
      createdEntries.push({ accountType: toAccountType as AccountTypeVal, bankAccountId: toBankId, amount });
    } else {
      const sign = ledgerSign(type, splits[0].accountType);
      for (const split of splits) {
        const ledgerAmount = sign * split.amount;
        await db.insert(ledgerEntries).values({
          transactionId: tx.id,
          accountType: split.accountType,
          bankAccountId: split.bankAccountId ?? null,
          amount: String(ledgerAmount),
          businessDate,
          source: 'TRANSACTION',
          sourceId: tx.id,
        });
        createdEntries.push({
          accountType: split.accountType,
          bankAccountId: split.bankAccountId,
          amount: ledgerAmount,
        });
      }
    }

    res.status(201).json({
      transaction: {
        ...tx,
        amount: Number(tx.amount),
        paymentSplits: createdEntries,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// PUT /api/transactions/:id
transactionsRouter.put('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const body = req.body as Partial<TransactionBody>;
    const userId = req.user!.id;

    // Fetch original transaction
    const original = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, id))
      .limit(1);
    if (!original.length) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    if (original[0].isVoided) {
      res.status(400).json({ error: 'Cannot update a voided transaction' });
      return;
    }

    const oldTx = original[0];

    // Reverse existing ledger entries
    const existingEntries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.transactionId, id));

    for (const entry of existingEntries) {
      await db.insert(ledgerEntries).values({
        transactionId: entry.transactionId ?? undefined,
        accountType: entry.accountType,
        bankAccountId: entry.bankAccountId ?? undefined,
        amount: String(-Number(entry.amount)), // reverse
        businessDate: entry.businessDate,
        source: 'TRANSACTION',
        sourceId: entry.sourceId ?? undefined,
      });
    }

    // Apply updates
    const newType = body.type ?? oldTx.type;
    const newAmount = body.amount ?? Number(oldTx.amount);
    const newDate = body.businessDate ?? oldTx.businessDate;
    const newSplits = body.splits;

    const [updatedTx] = await db
      .update(transactions)
      .set({
        type: newType,
        description: body.description ?? oldTx.description,
        amount: String(newAmount),
        businessDate: newDate,
        personName: body.personName !== undefined ? body.personName : oldTx.personName,
        reason: body.reason !== undefined ? body.reason : oldTx.reason,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, id))
      .returning();

    // Create new ledger entries from new splits (if provided)
    if (newSplits?.length) {
      const splitsTotal = newSplits.reduce((s, sp) => s + sp.amount, 0);
      if (Math.abs(splitsTotal - newAmount) > 0.01) {
        res.status(400).json({ error: `Splits sum (${splitsTotal}) must equal amount (${newAmount})` });
        return;
      }

      const sign = ledgerSign(newType, newSplits[0].accountType);
      for (const split of newSplits) {
        await db.insert(ledgerEntries).values({
          transactionId: id,
          accountType: split.accountType,
          bankAccountId: split.bankAccountId ?? undefined,
          amount: String(sign * split.amount),
          businessDate: newDate,
          source: 'TRANSACTION',
          sourceId: id,
        });
      }
    }

    // Audit log
    await db.insert(auditLogs).values({
      tableName: 'transactions',
      recordId: id,
      action: 'UPDATE',
      oldValue: oldTx as unknown as Record<string, unknown>,
      newValue: updatedTx as unknown as Record<string, unknown>,
      userId,
    });

    res.json({ transaction: { ...updatedTx, amount: Number(updatedTx.amount) } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});

// DELETE /api/transactions/:id — soft void + reverse ledger
transactionsRouter.delete('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params['id'] as string;
    const userId = req.user!.id;

    const found = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, id))
      .limit(1);
    if (!found.length) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    if (found[0].isVoided) {
      res.status(400).json({ error: 'Transaction is already voided' });
      return;
    }

    const oldTx = found[0];

    // Reverse all ledger entries
    const existingEntries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.transactionId, id));

    for (const entry of existingEntries) {
      await db.insert(ledgerEntries).values({
        transactionId: entry.transactionId ?? undefined,
        accountType: entry.accountType,
        bankAccountId: entry.bankAccountId ?? undefined,
        amount: String(-Number(entry.amount)),
        businessDate: entry.businessDate,
        source: 'TRANSACTION',
        sourceId: entry.sourceId ?? undefined,
      });
    }

    // Mark transaction as voided
    await db
      .update(transactions)
      .set({ isVoided: true, updatedBy: userId, updatedAt: new Date() })
      .where(eq(transactions.id, id));

    // Audit log
    await db.insert(auditLogs).values({
      tableName: 'transactions',
      recordId: id,
      action: 'DELETE',
      oldValue: oldTx as unknown as Record<string, unknown>,
      newValue: null,
      userId,
    });

    res.json({ message: 'Transaction voided successfully' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg });
  }
});
