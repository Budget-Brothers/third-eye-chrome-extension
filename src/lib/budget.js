// Feature 1: budget management — transactions, balances, purchase evaluation.
import { get, update } from './storage.js';

const DAY = 864e5;

export const normMerchant = (m = '') =>
  m.toLowerCase().replace(/\.(com|net|org)\b/g, '').replace(/[^a-z0-9]/g, '');

function sameMerchant(a, b) {
  const x = normMerchant(a), y = normMerchant(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

function isDuplicate(existing, tx) {
  if (existing.id === tx.id) return true;
  if (tx.orderId && existing.orderId === tx.orderId && existing.type === tx.type) return true;
  // Same purchase seen by two sources (e.g. browser detection + Gmail receipt).
  return (
    existing.source !== tx.source &&
    sameMerchant(existing.merchant, tx.merchant) &&
    Math.abs(existing.amount - tx.amount) < 0.01 &&
    Math.abs(existing.date - tx.date) < 3 * DAY
  );
}

/**
 * Add a purchase (positive amount) or refund (negative amount).
 * Returns { added, transaction }. Duplicates are ignored.
 */
export async function addTransaction(input) {
  const tx = {
    id: input.id ?? `manual:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    date: input.date ?? Date.now(),
    merchant: input.merchant ?? 'Unknown',
    amount: Math.round(Number(input.amount) * 100) / 100,
    category: input.category ?? 'Other',
    source: input.source ?? 'manual', // 'manual' | 'browser' | 'gmail'
    type: input.type ?? (input.amount < 0 ? 'refund' : 'purchase'),
    orderId: input.orderId,
    note: input.note,
  };
  if (!Number.isFinite(tx.amount) || tx.amount === 0) return { added: false, transaction: null };

  let added = false;
  await update('transactions', (txs) => {
    if (txs.some((t) => isDuplicate(t, tx))) return txs;
    added = true;
    // A refund goes back into the category of the purchase it belongs to.
    const original = tx.type === 'refund' && tx.orderId && txs.find((t) => t.orderId === tx.orderId && t.type === 'purchase');
    if (original) tx.category = original.category;
    txs.push(tx);
    return txs.sort((a, b) => b.date - a.date).slice(0, 2000);
  });
  return { added, transaction: tx };
}

export async function removeTransaction(id) {
  await update('transactions', (txs) => txs.filter((t) => t.id !== id));
}

const PERIOD_LABEL = { daily: 'today', weekly: 'this week', monthly: 'this month' };

/** Start and end (epoch ms) of the budget period containing `now`. Weeks start on Monday. */
export function periodBounds(cadence, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  if (cadence === 'daily') return [new Date(y, m, d).getTime(), new Date(y, m, d + 1).getTime()];
  if (cadence === 'weekly') {
    const monday = d - ((now.getDay() + 6) % 7);
    return [new Date(y, m, monday).getTime(), new Date(y, m, monday + 7).getTime()];
  }
  return [new Date(y, m, 1).getTime(), new Date(y, m + 1, 1).getTime()];
}

/** Spending and remaining balances for the current budget period (day, week or month). */
export async function getSummary(now = new Date()) {
  const budget = await get('budget');
  const txs = await get('transactions');
  // Budgets saved before the Budget tab existed only have monthlyTotal.
  const cadence = budget.amount > 0 ? budget.cadence : 'monthly';
  const total = budget.amount > 0 ? budget.amount : budget.monthlyTotal;
  const [start, end] = periodBounds(cadence, now);
  const periodTxs = txs.filter((t) => t.date >= start && t.date < end);

  // Category limits apply to the same period as the overall budget.
  const spentByCategory = {};
  for (const t of periodTxs) spentByCategory[t.category] = (spentByCategory[t.category] ?? 0) + t.amount;
  const spent = periodTxs.reduce((s, t) => s + t.amount, 0);

  const names = new Set([...Object.keys(budget.categories), ...Object.keys(spentByCategory)]);
  const categories = [...names].map((name) => {
    const limit = budget.categories[name] ?? 0;
    const catSpent = spentByCategory[name] ?? 0;
    return { name, limit, spent: catSpent, remaining: limit > 0 ? limit - catSpent : null };
  });

  return {
    isSet: total > 0,
    total,
    cadence,
    period: PERIOD_LABEL[cadence], // 'today' | 'this week' | 'this month'
    spent,
    remaining: total - spent,
    daysLeft: Math.max(1, Math.ceil((end - now.getTime()) / DAY)),
    categories,
    recent: txs.slice(0, 10),
  };
}

/**
 * How does spending `amount` in `category` affect the budget?
 * verdict: 'unset' | 'ok' | 'caution' | 'over'
 */
export async function evaluatePurchase(amount, category = 'Other') {
  const s = await getSummary();
  if (!s.isSet) return { verdict: 'unset', amount, category };

  const cat = s.categories.find((c) => c.name === category);
  const catRemaining = cat?.remaining ?? null;
  // The tighter of the overall balance and the category balance is what matters.
  const available = catRemaining === null ? s.remaining : Math.min(s.remaining, catRemaining);
  const limitedBy = catRemaining !== null && catRemaining < s.remaining ? 'category' : 'overall';
  const after = available - amount;

  let verdict = 'ok';
  if (after < 0) verdict = 'over';
  else if (available > 0 && amount / available > 0.5) verdict = 'caution';

  return {
    verdict,
    amount,
    category,
    limitedBy,
    available,
    remainingAfter: after,
    overallRemainingAfter: s.remaining - amount,
    shareOfAvailable: available > 0 ? amount / available : null,
    daysLeft: s.daysLeft,
    cadence: s.cadence,
    period: s.period,
    perDayAfter: (s.remaining - amount) / s.daysLeft,
  };
}
