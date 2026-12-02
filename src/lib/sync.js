// Sends the budget and purchases to the backend so its nudges use the same
// numbers the user sees. It only pushes. The browser's copy is the real one.
import { get, update } from './storage.js';
import { request } from './api.js';

// Turns the Budget tab's amount and cadence into the backend's /v1/settings fields.
export function budgetToSettings(budget) {
  const cadence = budget.amount > 0 ? budget.cadence : 'monthly';
  const cents = Math.round((budget.amount > 0 ? budget.amount : budget.monthlyTotal) * 100);
  return {
    daily_budget_cents: cadence === 'daily' ? cents : 0, // 0 turns a budget off
    weekly_budget_cents: cadence === 'weekly' ? cents : 0,
    monthly_budget_cents: cadence === 'monthly' ? cents : 0,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

// Sends the budget, unless it's the same as last time.
export async function syncBudget() {
  const body = budgetToSettings(await get('budget'));
  const fingerprint = JSON.stringify(body);
  if ((await get('backendSync')).budget === fingerprint) return false;
  await request('/v1/settings', { method: 'PUT', body });
  await update('backendSync', (s) => ({ ...s, budget: fingerprint }));
  return true;
}

const localDate = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// The backend only takes extension and manual purchases. Refunds and our own
// Gmail imports don't fit yet, so those stay in the browser.
const canSync = (tx) => tx.amount > 0 && tx.source !== 'gmail';

let queue = Promise.resolve();

// Sends every purchase the backend doesn't have yet. The transaction id goes in
// source_ref and the backend skips repeats, so running it twice is fine.
export function syncPurchases() {
  queue = queue.catch(() => {}).then(async () => {
    const sent = new Set((await get('backendSync')).purchaseIds);
    const todo = (await get('transactions')).filter((tx) => canSync(tx) && !sent.has(tx.id));
    for (const tx of todo) {
      await request('/v1/purchases', {
        method: 'POST',
        body: {
          source: tx.source === 'manual' ? 'manual' : 'extension',
          source_ref: tx.id,
          merchant: tx.merchant,
          total_cents: Math.round(tx.amount * 100),
          purchased_on: localDate(tx.date),
          category: tx.category,
        },
      });
      await update('backendSync', (s) => ({ ...s, purchaseIds: [...s.purchaseIds, tx.id].slice(-2000) }));
    }
    return todo.length;
  });
  return queue;
}
