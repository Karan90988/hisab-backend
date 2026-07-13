import { db } from '../db/index.js';
import { dayClosings } from '../db/schema.js';
import { eq, gte, lte, and, desc } from 'drizzle-orm';

export class DhandaService {
  async getDhandaForDate(date: string) {
    const result = await db
      .select()
      .from(dayClosings)
      .where(eq(dayClosings.businessDate, date))
      .limit(1);
    return result[0] || null;
  }

  async getDhandaHistory(startDate: string, endDate: string) {
    return db
      .select({
        date: dayClosings.businessDate,
        dhanda: dayClosings.dhandaAmount,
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
  }

  async getSummary(startDate: string, endDate: string) {
    const history = await this.getDhandaHistory(startDate, endDate);
    if (!history.length) {
      return { total: 0, avg: 0, highest: null, lowest: null, count: 0 };
    }

    const amounts = history.map((h) => Number(h.dhanda));
    const total = amounts.reduce((a, b) => a + b, 0);
    const maxIdx = amounts.indexOf(Math.max(...amounts));
    const minIdx = amounts.indexOf(Math.min(...amounts));
    const highest = history[maxIdx];
    const lowest = history[minIdx];

    return {
      total,
      avg: total / amounts.length,
      highest: { date: highest.date, amount: Number(highest.dhanda) },
      lowest: { date: lowest.date, amount: Number(lowest.dhanda) },
      count: history.length,
    };
  }
}
