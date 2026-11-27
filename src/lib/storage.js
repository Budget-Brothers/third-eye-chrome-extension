// Thin wrapper around chrome.storage.local with defaults for every key.

export const DEFAULTS = {
  budget: {
    monthlyTotal: 0, // 0 = not set yet
    // Per-category monthly limits. 0 = no limit for that category.
    categories: { Groceries: 0, Electronics: 0, Clothing: 0, Home: 0, Entertainment: 0, Other: 0 },
  },
  transactions: [], // { id, date, merchant, amount, category, source, type, orderId?, note? }
  settings: {
    notificationsEnabled: true,
    snoozeUntil: 0, // epoch ms
    disabledSites: [], // site ids from src/content/sites.js
    dwellSeconds: 30, // time on a product page before it counts as "considering"
    aiEndpoint: '', // your backend; empty = built-in rule-based advice
  },
  priceHistory: {}, // { [productKey]: { title, points: [{ t, p }] } }
  gmail: { connected: false, lastSync: 0, seenIds: [] },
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
