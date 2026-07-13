import {
  pgTable,
  uuid,
  varchar,
  text,
  decimal,
  boolean,
  integer,
  timestamp,
  date,
  json,
  pgEnum,
  unique,
} from 'drizzle-orm/pg-core';

// ─── Enums ────────────────────────────────────────────────────────────────────

export const userRoleEnum = pgEnum('user_role', ['ADMIN', 'MEMBER']);

export const transactionTypeEnum = pgEnum('transaction_type', [
  'ENTRY',
  'MONEY_GIVEN',
  'MONEY_RECEIVED',
  'TRANSFER',
]);

export const accountTypeEnum = pgEnum('account_type', [
  'RESERVE_CASH',
  'TODAY_CASH',
  'BANK',
]);

export const ledgerSourceEnum = pgEnum('ledger_source', [
  'TRANSACTION',
  'DAY_CLOSE_ROLLOVER',
  'QR_SETTLEMENT',
]);

export const auditActionEnum = pgEnum('audit_action', ['INSERT', 'UPDATE', 'DELETE']);

// ─── Tables ───────────────────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  pinHash: varchar('pin_hash', { length: 255 }).notNull(),
  role: userRoleEnum('role').default('MEMBER').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const cashConfig = pgTable('cash_config', {
  id: varchar('id', { length: 50 }).primaryKey(), // always 'singleton'
  openingBalance: decimal('opening_balance', { precision: 12, scale: 2 }).notNull().default('0'),
  openingDate: date('opening_date').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const bankAccounts = pgTable('bank_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  openingBalance: decimal('opening_balance', { precision: 12, scale: 2 }).notNull().default('0'),
  openingDate: date('opening_date').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const qrAccounts = pgTable('qr_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  bankAccountId: uuid('bank_account_id')
    .notNull()
    .references(() => bankAccounts.id),
  settlementHour: integer('settlement_hour').default(2).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: transactionTypeEnum('type').notNull(),
  description: varchar('description', { length: 255 }).notNull(),
  amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
  businessDate: date('business_date').notNull(),
  personName: varchar('person_name', { length: 100 }),
  reason: varchar('reason', { length: 255 }),
  fromAccountType: varchar('from_account_type', { length: 20 }),
  fromBankId: uuid('from_bank_id').references(() => bankAccounts.id),
  toAccountType: varchar('to_account_type', { length: 20 }),
  toBankId: uuid('to_bank_id').references(() => bankAccounts.id),
  isVoided: boolean('is_voided').default(false).notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const ledgerEntries = pgTable('ledger_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  accountType: accountTypeEnum('account_type').notNull(),
  bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
  amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
  businessDate: date('business_date').notNull(),
  source: ledgerSourceEnum('source').notNull(),
  sourceId: varchar('source_id', { length: 50 }),
  createdAt: timestamp('created_at').defaultNow(),
});

export const dayClosings = pgTable(
  'day_closings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessDate: date('business_date').notNull(),
    remainingCash: decimal('remaining_cash', { precision: 12, scale: 2 }).notNull(),
    qrCollections: json('qr_collections').notNull(),
    todaysCashUsed: decimal('todays_cash_used', { precision: 12, scale: 2 }).notNull(),
    todaysCashCollection: decimal('todays_cash_collection', { precision: 12, scale: 2 }).notNull(),
    dhandaAmount: decimal('dhanda_amount', { precision: 12, scale: 2 }).notNull(),
    closedBy: uuid('closed_by')
      .notNull()
      .references(() => users.id),
    closedAt: timestamp('closed_at').defaultNow(),
    cashRolledOver: boolean('cash_rolled_over').default(false).notNull(),
  },
  (table) => ({
    uniqueBusinessDate: unique().on(table.businessDate),
  })
);

export const qrSettlements = pgTable('qr_settlements', {
  id: uuid('id').primaryKey().defaultRandom(),
  qrAccountId: uuid('qr_account_id')
    .notNull()
    .references(() => qrAccounts.id),
  dayClosingId: uuid('day_closing_id')
    .notNull()
    .references(() => dayClosings.id),
  businessDate: date('business_date').notNull(),
  amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
  settledAt: timestamp('settled_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tableName: varchar('table_name', { length: 50 }).notNull(),
  recordId: varchar('record_id', { length: 50 }).notNull(),
  action: auditActionEnum('action').notNull(),
  oldValue: json('old_value'),
  newValue: json('new_value'),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at').defaultNow(),
});

// ─── Inferred Types ───────────────────────────────────────────────────────────

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type CashConfig = typeof cashConfig.$inferSelect;
export type NewCashConfig = typeof cashConfig.$inferInsert;

export type BankAccount = typeof bankAccounts.$inferSelect;
export type NewBankAccount = typeof bankAccounts.$inferInsert;

export type QrAccount = typeof qrAccounts.$inferSelect;
export type NewQrAccount = typeof qrAccounts.$inferInsert;

export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;

export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type NewLedgerEntry = typeof ledgerEntries.$inferInsert;

export type DayClosing = typeof dayClosings.$inferSelect;
export type NewDayClosing = typeof dayClosings.$inferInsert;

export type QrSettlement = typeof qrSettlements.$inferSelect;
export type NewQrSettlement = typeof qrSettlements.$inferInsert;

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
