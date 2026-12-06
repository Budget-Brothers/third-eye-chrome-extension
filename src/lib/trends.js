// Numbers for the popup's Trends tab: what was spent and what was skipped in
// the current budget period, plus spending for each of the last 7 days.
import { get, update } from './storage.js';
import { getSummary, periodBounds } from './budget.js';

const DAY = 864e5;

// A skip is an item they said "Never mind" to at the add to cart dialog.
// One entry per product, so clicking Never mind twice doesn't count twice.
export async function addSkip({ productKey, title, price }) {
  if (!title || !(price > 0)) return;
  const key = productKey ?? title;
  await update('skips', (skips) =>
    [{ key, title, price, date: Date.now() }, ...skips.filter((s) => s.key !== key)].slice(0, 200));
}

// They added it after all, so it's not skipped anymore.
export async function removeSkip({ productKey, title }) {
  await update('skips', (skips) => skips.filter((s) => s.key !== productKey && s.title !== title));
}

export async function getTrends(now = new Date()) {
  const summary = await getSummary(now);
  const [start, end] = periodBounds(summary.cadence, now);
  const skips = (await get('skips')).filter((s) => s.date >= start && s.date < end);
  const txs = await get('transactions');

  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).getTime();
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1).getTime();
    const total = txs.filter((t) => t.date >= from && t.date < to).reduce((sum, t) => sum + t.amount, 0);
    days.push({
      label: new Date(from).toLocaleDateString(undefined, { weekday: 'short' }),
      amount: Math.max(0, total), // a day of refunds shows as nothing spent
      isToday: from === midnight,
    });
  }

  return {
    cadence: summary.cadence,
    period: summary.period, // 'today' | 'this week' | 'this month'
    spent: summary.spent,
    skipped: skips.reduce((sum, s) => sum + s.price, 0),
    skippedItems: skips.slice(0, 5).map(({ title, price }) => ({ title, price })),
    skippedCount: skips.length,
    days,
    last7Total: days.reduce((sum, d) => sum + d.amount, 0),
  };
}
