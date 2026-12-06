// Tells the content script what to show on each Amazon page (budget, settings,
// goal match). Also handles messages from the popup and options page.
import { get, update } from '../lib/storage.js';
import { addTransaction, getSummary } from '../lib/budget.js';
import { matchProduct } from '../lib/goals.js';
import { recordObservation, getInsight } from '../lib/priceHistory.js';
import { chat } from '../lib/ai.js';
import * as gmail from '../lib/gmail.js';
import { connectionStatus, request, wake } from '../lib/api.js';
import { syncBudget, syncPurchases } from '../lib/sync.js';
import { addSkip, removeSkip, getTrends } from '../lib/trends.js';

const GMAIL_ALARM = 'gmail-sync';

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.alarms.create(GMAIL_ALARM, { periodInMinutes: 360 });
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

const warn = (what) => (err) => console.warn(`[FinanceBro] ${what}:`, err?.message ?? err);

// Registers with the backend the first time, logs if it worked, then sends the
// budget and any purchases the backend doesn't have yet.
async function connectBackend() {
  const status = await connectionStatus();
  console[status.connected ? 'info' : 'warn']('[FinanceBro] backend:', status);
  if (!status.connected) return;
  await syncBudget().catch(warn('budget sync'));
  await syncPurchases().catch(warn('purchase sync'));
}
chrome.runtime.onInstalled.addListener(connectBackend);
chrome.runtime.onStartup.addListener(connectBackend);

// The popup and options page save straight to storage, so we watch for changes here.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.budget) syncBudget().catch(warn('budget sync'));
  if (changes.transactions) syncPurchases().catch(warn('purchase sync'));
});

// The Render server sleeps after 15 minutes and takes about a minute to wake up.
// Ping it when they open a product page so it's awake by the time they click
// Add to cart.
let lastWake = 0;
function keepWarm() {
  if (Date.now() - lastWake < 10 * 60000) return;
  lastWake = Date.now();
  wake().catch(() => { lastWake = 0; });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === GMAIL_ALARM) gmail.sync().catch((e) => console.warn('[FinanceBro] Gmail sync:', e));
});

// Items they added anyway after the add to cart dialog, as { title, price }.
// The checkout dialog lists them. Session storage, so it clears when Chrome closes.
const FLAGGED_KEY = 'flagged';
const LAST_ORDER_NUDGE_KEY = 'lastOrderNudge';

// The content script calls this on every product, cart and checkout page.
// It saves the price and cart total, then sends back what the page needs for
// the banner and dialogs. Snooze and the store switch are already applied to
// the two interrupt flags.
async function handlePageContext(ctx) {
  if (ctx.price && ctx.productKey) await recordObservation(ctx.productKey, ctx.price, ctx.title);
  const cartKey = `cart:${ctx.site}`;
  if (ctx.cartTotal) await chrome.storage.session.set({ [cartKey]: { total: ctx.cartTotal, at: Date.now() } });

  const [settings, budget, summary, session] = await Promise.all([
    get('settings'),
    get('budget'),
    getSummary(),
    chrome.storage.session.get([cartKey, FLAGGED_KEY]),
  ]);
  const muted = Date.now() < settings.snoozeUntil || settings.disabledSites.includes(ctx.site);
  if (!muted && (settings.interruptShopping || settings.interruptCheckout)) keepWarm();
  const insight = ctx.productKey && ctx.price ? await getInsight(ctx.productKey, ctx.price) : null;

  return {
    interruptShopping: settings.interruptShopping && !muted,
    interruptCheckout: settings.interruptCheckout && !muted,
    coolOffPurchase: settings.coolOffPurchase,
    coolOffCheckout: settings.coolOffCheckout,
    coolOffSeconds: settings.coolOffSeconds,
    // The backend can't do nudges for a daily budget.
    aiNudges: summary.cadence !== 'daily',
    goalTitle: budget.goalTitle,
    match: matchProduct(budget.goalText, `${ctx.title ?? ''} ${ctx.breadcrumb ?? ''}`),
    budget: {
      isSet: summary.isSet,
      total: summary.total,
      cadence: summary.cadence,
      period: summary.period,
      spent: summary.spent,
      remaining: summary.remaining,
    },
    insight: insight?.available ? { rating: insight.rating, avg: insight.avg, min: insight.min } : null,
    cartTotal: session[cartKey]?.total ?? null,
    flagged: (session[FLAGGED_KEY] ?? []).map((item) => item.title),
  };
}

async function flagItem({ title, price, productKey }) {
  if (!title) return;
  await removeSkip({ productKey, title }); // they added it, so it's no longer skipped
  const flagged = (await chrome.storage.session.get(FLAGGED_KEY))[FLAGGED_KEY] ?? [];
  if (flagged.some((item) => item.title === title)) return;
  await chrome.storage.session.set({ [FLAGGED_KEY]: [...flagged, { title, price: price ?? null }].slice(-20) });
}

// ---- Backend nudges -------------------------------------------------------
// A dialog asks for a nudge when it opens and reports the button pressed when
// it closes. The nudge can come back after they've already clicked, so the
// outcome waits for it.
const pendingNudges = new Map(); // requestId -> Promise<nudge | null>

const cents = (dollars) => Math.round(dollars * 100);

async function fetchNudge(m) {
  if (m.kind === 'product') {
    return request('/v1/nudges/product', {
      method: 'POST',
      body: { site: m.site, page_url: m.pageUrl, product_name: m.title, price_cents: cents(m.price) },
    });
  }
  const flagged = (await chrome.storage.session.get(FLAGGED_KEY))[FLAGGED_KEY] ?? [];
  const nudge = await request('/v1/nudges', {
    method: 'POST',
    body: {
      stage: 'checkout',
      site: m.site,
      page_url: m.pageUrl,
      cart_total_cents: cents(m.total),
      // We only know the items that went through the add to cart dialog.
      cart_items: flagged.filter((item) => item.price > 0).map((item) => ({ name: item.title, price_cents: cents(item.price) })),
    },
  });
  await chrome.storage.session.set({ [LAST_ORDER_NUDGE_KEY]: nudge.nudge_id });
  return nudge;
}

// Returns { nudgeId, show, headline, message }, or null if the call failed.
async function requestNudge(m) {
  const pending = fetchNudge(m).catch((err) => { warn('nudge')(err); return null; });
  pendingNudges.set(m.requestId, pending);
  const nudge = await pending;
  return nudge && { nudgeId: nudge.nudge_id, show: nudge.show, headline: nudge.headline, message: nudge.message };
}

// Chat about a nudge. The backend saves nothing, so the page sends the whole
// thread every time. The LLM gets 25 seconds on the server, so wait a bit longer
// than that but stay under the 30 seconds Chrome gives a service worker.
async function nudgeChat({ nudgeId, messages }) {
  const res = await request(`/v1/nudges/${encodeURIComponent(nudgeId)}/chat`, {
    method: 'POST',
    body: { messages },
    timeoutMs: 28000,
  });
  return { reply: res.reply };
}

const postOutcome = (nudgeId, outcome) =>
  request(`/v1/nudges/${nudgeId}/outcome`, { method: 'POST', body: { outcome } });

// The page sends nudgeId if it already has it. That matters when the worker
// went to sleep while they were chatting and forgot pendingNudges.
async function reportOutcome({ requestId, nudgeId, outcome }) {
  const id = nudgeId ?? (await pendingNudges.get(requestId))?.nudge_id;
  pendingNudges.delete(requestId);
  if (id) await postOutcome(id, outcome).catch(warn('nudge outcome'));
}

async function handlePurchaseCompleted({ site, siteName, total }) {
  const key = `cart:${site}`;
  const amount = total ?? (await chrome.storage.session.get(key))[key]?.total;
  if (!(amount > 0)) return { added: false };
  // They placed the order, so mark the last checkout nudge as purchased.
  const lastNudge = (await chrome.storage.session.get(LAST_ORDER_NUDGE_KEY))[LAST_ORDER_NUDGE_KEY];
  if (lastNudge) postOutcome(lastNudge, 'purchased').catch(warn('nudge outcome'));
  await chrome.storage.session.remove([key, FLAGGED_KEY, LAST_ORDER_NUDGE_KEY]);
  return addTransaction({
    id: `browser:${site}:${Date.now()}`,
    merchant: siteName,
    amount,
    category: 'Other', // refined when the Gmail receipt arrives, or edit by hand
    source: 'browser',
    note: 'Detected at checkout',
  });
}

const handlers = {
  PAGE_CONTEXT: (m) => handlePageContext(m.context),
  PURCHASE_COMPLETED: (m) => handlePurchaseCompleted(m),
  FLAG_ITEM: (m) => flagItem(m),
  SKIP_ITEM: (m) => addSkip(m),
  GET_TRENDS: () => getTrends(),
  NUDGE: (m) => requestNudge(m),
  NUDGE_OUTCOME: (m) => reportOutcome(m),
  NUDGE_CHAT: (m) => nudgeChat(m),
  GET_SUMMARY: () => getSummary(),
  ADD_TRANSACTION: (m) => addTransaction(m.transaction),
  CHAT: async (m) => ({ text: await chat(m.question, { summary: await getSummary() }) }),
  SNOOZE: (m) => update('settings', (s) => ({ ...s, snoozeUntil: Date.now() + (m.minutes ?? 60) * 60000 })),
  GMAIL_CONNECT: async () => {
    await gmail.connect();
    return gmail.sync({ interactive: true });
  },
  GMAIL_DISCONNECT: () => gmail.disconnect(),
  GMAIL_SYNC: () => gmail.sync({ interactive: true }),
  BACKEND_STATUS: () => connectionStatus(),
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  Promise.resolve(handler(message))
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: String(err?.message ?? err) }));
  return true; // keep the channel open for the async response
});
