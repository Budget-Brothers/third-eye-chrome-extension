// Thin wrapper around chrome.storage.local with defaults for every key.

export const DEFAULTS = {
  budget: {
    monthlyTotal: 0, // 0 = not set yet
    // Per-category monthly limits. 0 = no limit for that category.
    categories: { Groceries: 0, Electronics: 0, Clothing: 0, Home: 0, Entertainment: 0, Other: 0 },
    // Budget tab. Backend maps these to daily/weekly/monthly_budget_cents.
    amount: 0, // whole dollars; 0 = not set yet
    cadence: 'monthly', // 'daily' | 'weekly' | 'monthly'
    // Goal fields live only in this browser until the backend has them.
    goalTitle: '',
    goalText: '', // free text: what the user wants to cut back on
  },
  transactions: [], // { id, date, merchant, amount, category, source, type, orderId?, note? }
  settings: {
    snoozeUntil: 0, // epoch ms
    disabledSites: [], // site ids from src/content/sites.js
    aiEndpoint: '', // your backend; empty = built-in rule-based advice
    // Settings tab. Local only until the backend's /v1/settings has them.
    interruptShopping: true, // product pages and add to cart
    interruptCheckout: true, // cart and checkout
    coolOffPurchase: false, // wait before Add to cart unlocks (needs interruptShopping)
    coolOffCheckout: true, // wait before Place order unlocks (needs interruptCheckout)
    coolOffSeconds: 10, // fixed for now; not shown in the UI
  },
  priceHistory: {}, // { [productKey]: { title, points: [{ t, p }] } }
  gmail: { connected: false, lastSync: 0, seenIds: [] },
  skips: [], // items they said Never mind to: { key, title, price, date }. See lib/trends.js
  // What's already been sent to the backend. See lib/sync.js.
  backendSync: { budget: '', purchaseIds: [] },
};

export async function get(key) {
  const stored = (await chrome.storage.local.get(key))[key];
  const def = structuredClone(DEFAULTS[key]);
  if (stored === undefined) return def;
  // Shallow-merge objects so newly added default fields appear after updates.
  return Array.isArray(def) || typeof def !== 'object' ? stored : { ...def, ...stored };
}

export async function set(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

/** Read-modify-write. `fn` may mutate and/or return the new value. */
export async function update(key, fn) {
  const current = await get(key);
  const next = (await fn(current)) ?? current;
  await set(key, next);
  return next;
}

export async function resetAll() {
  await chrome.storage.local.clear();
}
