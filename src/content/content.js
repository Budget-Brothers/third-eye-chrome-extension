// Runs on supported stores. Works out what kind of page this is and how
// serious the shopper looks, reports that to the background worker, and
// renders the advice card when the worker says it is worth showing.
(() => {
  const site = globalThis.BC_SITES?.find((s) => s.host.test(location.hostname));
  if (!site) return;

  const DEFAULT_DWELL_MS = 30000;
  let dwellTimer = null;
  let lastUrl = '';
  let dismissedFor = new Set(); // page keys the user dismissed this visit

  const send = (message) =>
    chrome.runtime.sendMessage(message).catch(() => null); // worker may be restarting

  const text = (selector) => {
    for (const el of document.querySelectorAll(selector)) {
      const t = el.textContent.trim();
      if (t) return t;
    }
    return '';
  };

  const parsePrice = (s) => {
    const m = s.match(/\$\s?([\d,]+(?:\.\d{1,2})?)/) ?? s.match(/^([\d,]+\.\d{2})$/);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  };

  function readContext(intent) {
    const url = new URL(location.href);
    const pageType = site.pageType(url);
    const productId = pageType === 'product' ? site.productId(url) : null;
    return {
      site: site.id,
      siteName: site.name,
      pageType,
      intent,
      productKey: productId ? `${site.id}:${productId}` : null,
      title: pageType === 'product' ? text(site.sel.title).slice(0, 200) : '',
      breadcrumb: pageType === 'product' ? text(site.sel.breadcrumb).replace(/\s+/g, ' ').slice(0, 200) : '',
      price: pageType === 'product' ? parsePrice(text(site.sel.price)) : null,
      cartTotal: pageType === 'cart' || pageType === 'checkout' ? parsePrice(text(site.sel.cartTotal)) : null,
    };
  }

  async function report(intent) {
    const context = readContext(intent);
    const pageKey = `${context.pageType}:${context.productKey ?? location.pathname}`;
    const res = await send({ type: 'PAGE_CONTEXT', context });
    if (res?.ok && res.result.show && !dismissedFor.has(pageKey)) showCard(res.result, pageKey);
  }

  // ---- Intent detection -------------------------------------------------
  function onPage() {
    clearTimeout(dwellTimer);
    removeCard();
    const pageType = site.pageType(new URL(location.href));

    if (pageType === 'browse') return; // casual browsing: stay silent
    if (pageType === 'confirmation') return onConfirmation();
    if (pageType === 'cart' || pageType === 'checkout') return report(pageType);

    // Product page: log the price quietly, then only speak up if they linger.
    report('viewing');
    chrome.storage.local.get('settings').then(({ settings }) => {
      const ms = (settings?.dwellSeconds ?? DEFAULT_DWELL_MS / 1000) * 1000;
      dwellTimer = setTimeout(() => {
        if (document.visibilityState === 'visible') report('dwell');
      }, ms);
    });
  }

  function onConfirmation() {
    const flag = `bc-logged:${location.pathname}${location.search}`;
    if (sessionStorage.getItem(flag)) return; // reload of the same confirmation
    sessionStorage.setItem(flag, '1');
    send({ type: 'PURCHASE_COMPLETED', site: site.id, siteName: site.name });
  }

  document.addEventListener(
    'click',
    (e) => {
      if (site.sel.addToCart && e.target.closest?.(site.sel.addToCart)) {
        clearTimeout(dwellTimer);
        report('add_to_cart');
      }
    },
    true
  );

  // Stores are partly single-page apps; poll for URL changes.
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(onPage, 800); // let the new page render
    }
  }, 1000);

  // ---- Advice card ------------------------------------------------------
  const HOST_ID = 'finance-bro-card';
  const COLORS = { ok: '#16805c', caution: '#b26a00', over: '#c0392b', unset: '#4a5568' };

  function removeCard() {
    document.getElementById(HOST_ID)?.remove();
  }

  function showCard({ advice, insight }, pageKey) {
    removeCard();
    const host = document.createElement('div');
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: 'closed' });
    const color = COLORS[advice.verdict] ?? COLORS.unset;

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; }
      .card { width: 320px; box-sizing: border-box; padding: 14px 16px; border-radius: 12px; background: #fff;
        color: #1a202c; font: 14px/1.45 system-ui, sans-serif; box-shadow: 0 8px 30px rgba(0,0,0,.22);
        border-left: 5px solid ${color}; }
      .head { display: flex; justify-content: space-between; align-items: start; gap: 8px; }
      h2 { margin: 0 0 6px; font-size: 15px; color: ${color}; }
      p { margin: 0 0 8px; }
      .muted { color: #5a6474; font-size: 12px; }
      .x { border: 0; background: none; font-size: 18px; line-height: 1; cursor: pointer; color: #5a6474; padding: 0; }
      .actions { display: flex; gap: 6px; margin-top: 10px; }
      .actions button { flex: 1; padding: 6px 4px; border: 1px solid #cbd5e0; border-radius: 8px; background: #f7fafc;
        font: inherit; font-size: 12px; cursor: pointer; color: #1a202c; }
      .actions button:hover { background: #edf2f7; }
    `;

    const el = (tag, props = {}, ...children) => {
      const node = Object.assign(document.createElement(tag), props);
      node.append(...children);
      return node;
    };
    const close = () => { dismissedFor.add(pageKey); removeCard(); };

    const card = el('div', { className: 'card', role: 'status' },
      el('div', { className: 'head' },
        el('h2', { textContent: advice.headline }),
        el('button', { className: 'x', title: 'Dismiss', textContent: '×', onclick: close })),
      el('p', { textContent: advice.text }));

    if (insight && !insight.available) {
      card.append(el('p', { className: 'muted', textContent: 'No price history for this item yet.' }));
    } else if (insight?.available) {
      card.append(el('p', {
        className: 'muted',
        textContent: `Seen from $${insight.min.toFixed(2)} to $${insight.max.toFixed(2)} (${insight.count} readings).`,
      }));
    }

    card.append(el('div', { className: 'actions' },
      el('button', { textContent: 'Snooze 1 hour', onclick: () => { send({ type: 'SNOOZE', minutes: 60 }); close(); } }),
      el('button', { textContent: `Off for ${site.name}`, onclick: () => { send({ type: 'DISABLE_SITE', site: site.id }); close(); } })));

    root.append(style, card);
    document.documentElement.append(host);
  }
})();
