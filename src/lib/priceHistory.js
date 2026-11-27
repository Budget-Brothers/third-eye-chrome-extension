// Feature 4: historical price tracking.
// The template records every price the extension itself observes, so history
// builds up locally over time. Plug a real data source into fetchExternalHistory.
import { get, update } from './storage.js';

const DAY = 864e5;
const MAX_POINTS = 180;
const MAX_PRODUCTS = 500;

/** TODO: return [{ t: epochMs, p: price }] from a price-history API via your backend. */
async function fetchExternalHistory(_productKey) {
  return null;
}

export async function recordObservation(productKey, price, title = '') {
  if (!productKey || !(price > 0)) return;
  await update('priceHistory', (all) => {
    const entry = (all[productKey] ??= { title, points: [] });
    if (title) entry.title = title;
    const last = entry.points.at(-1);
    // At most one point per day unless the price changed.
    if (last && last.p === price && Date.now() - last.t < DAY) return all;
    entry.points.push({ t: Date.now(), p: price });
    entry.points = entry.points.slice(-MAX_POINTS);
    const keys = Object.keys(all);
    if (keys.length > MAX_PRODUCTS) {
      keys.sort((a, b) => (all[a].points.at(-1)?.t ?? 0) - (all[b].points.at(-1)?.t ?? 0));
      for (const k of keys.slice(0, keys.length - MAX_PRODUCTS)) delete all[k];
    }
    return all;
  });
}

/**
 * rating: 'good' (near the low), 'typical', 'high' (unusually expensive),
 * or available:false when there is not enough data to say.
 */
export async function getInsight(productKey, currentPrice) {
  const external = await fetchExternalHistory(productKey);
  const local = (await get('priceHistory'))[productKey]?.points ?? [];
  const points = external ?? local;
  const prior = points.filter((pt) => Date.now() - pt.t > DAY / 2); // exclude today's reading
  if (prior.length < 3) return { available: false, count: points.length };

  const prices = prior.map((pt) => pt.p);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;

  let rating = 'typical';
  if (currentPrice <= min * 1.02 || currentPrice <= avg * 0.9) rating = 'good';
  else if (currentPrice >= avg * 1.1) rating = 'high';

  return { available: true, rating, min, max, avg, count: prior.length, since: prior[0].t, points };
}
