// Central coordinator: receives page context from content scripts, decides
// whether advice is worth showing, and serves the popup/options pages.
import { get, update } from '../lib/storage.js';
import { addTransaction, evaluatePurchase, getSummary } from '../lib/budget.js';
import { categorize } from '../lib/categorize.js';
import { recordObservation, getInsight } from '../lib/priceHistory.js';
import { advise, chat } from '../lib/ai.js';
import * as gmail from '../lib/gmail.js';
import { connectionStatus } from '../lib/api.js';

const GMAIL_ALARM = 'gmail-sync';

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.alarms.create(GMAIL_ALARM, { periodInMinutes: 360 });
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

// Backend connection: register this install (first run only) and log the result.
// No feature uses the backend yet — see src/lib/api.js.
async function connectBackend() {
  const status = await connectionStatus();
  console[status.connected ? 'info' : 'warn']('[FinanceBro] backend:', status);
}
chrome.runtime.onInstalled.addListener(connectBackend);
chrome.runtime.onStartup.addListener(connectBackend);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === GMAIL_ALARM) gmail.sync().catch((e) => console.warn('[FinanceBro] Gmail sync:', e));
});

// Feature 6: context-aware notifications. Strong intent (cart, checkout,
// add-to-cart) always gets advice; lingering on a product page only does when
// there is something worth saying; plain browsing never interrupts.
const STRONG_INTENT = new Set(['add_to_cart', 'cart', 'checkout']);
// Which Settings switch covers each intent. "Interrupt while shopping" covers
// product pages; "Interrupt at checkout" covers the cart and checkout.
const INTERRUPT_SETTING = {
  dwell: 'interruptShopping',
  add_to_cart: 'interruptShopping',
  cart: 'interruptCheckout',
  checkout: 'interruptCheckout',
};

async function handlePageContext(ctx) {
  if (ctx.price && ctx.productKey) await recordObservation(ctx.productKey, ctx.price, ctx.title);
  if (ctx.cartTotal) {
    await chrome.storage.session.set({ [`cart:${ctx.site}`]: { total: ctx.cartTotal, at: Date.now() } });
  }
  if (ctx.intent === 'none' || ctx.intent === 'viewing') return { show: false };

  const settings = await get('settings');
  const muted =
    !settings[INTERRUPT_SETTING[ctx.intent]] ||
    Date.now() < settings.snoozeUntil ||
    settings.disabledSites.includes(ctx.site);
  if (muted) return { show: false };

  const amount = ctx.pageType === 'product' ? ctx.price : ctx.cartTotal ?? ctx.price;
  if (!(amount > 0)) return { show: false };

  const category = categorize(`${ctx.title ?? ''} ${ctx.breadcrumb ?? ''}`);
  const evaluation = await evaluatePurchase(amount, category);
  const insight = ctx.productKey && ctx.price ? await getInsight(ctx.productKey, ctx.price) : null;

  const concerning = ['caution', 'over'].includes(evaluation.verdict) || insight?.rating === 'high';
  if (!STRONG_INTENT.has(ctx.intent) && !concerning) return { show: false };

  const product = { title: ctx.title, price: ctx.price, site: ctx.siteName, pageType: ctx.pageType };
  const advice = await advise({ product, evaluation, insight });
  return { show: true, advice, evaluation, insight };
}

async function handlePurchaseCompleted({ site, siteName, total }) {
  const key = `cart:${site}`;
  const amount = total ?? (await chrome.storage.session.get(key))[key]?.total;
  if (!(amount > 0)) return { added: false };
  await chrome.storage.session.remove(key);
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
  GET_SUMMARY: () => getSummary(),
  ADD_TRANSACTION: (m) => addTransaction(m.transaction),
  CHAT: async (m) => ({ text: await chat(m.question, { summary: await getSummary() }) }),
  SNOOZE: (m) => update('settings', (s) => ({ ...s, snoozeUntil: Date.now() + (m.minutes ?? 60) * 60000 })),
  DISABLE_SITE: (m) =>
    update('settings', (s) => ({ ...s, disabledSites: [...new Set([...s.disabledSites, m.site])] })),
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
