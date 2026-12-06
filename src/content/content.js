// Runs on Amazon pages.
//   1. Product page: banner at the top with how much budget is left.
//   2. Add to cart / Buy now: if the product matches the user's goals, we hold
//      the click and ask if they're sure. Timer too if it's turned on.
//   3. Place order: same dialog, but for the whole order.
// The service worker sends the budget, settings and goal match for each page.
// The dialogs also get a nudge message from the backend and tell it which
// button was pressed. Once the nudge is in, the user can chat about it.
(() => {
  const site = globalThis.BC_SITES?.find((s) => s.host.test(location.hostname));
  if (!site) return;

  let pageKey = ''; // which page we last set up for, see keyOf
  let pageType = 'browse';
  let context = null; // title, price and cart total read off the page
  let state = null; // what the worker sent back for this page. null until it does
  let pending = null; // the request for it, while we're still waiting
  let visit = 0; // goes up on every page change so we can ignore old replies
  let bannerDismissed = false; // resets on a full page load
  let replaying = false; // true while we re-click the button after they confirm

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

  const money = (n) => `$${Math.abs(n).toFixed(2)}`;
  const shorten = (s, max = 70) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(Boolean));
    return node;
  };

  function readContext() {
    const url = new URL(location.href);
    const productId = pageType === 'product' ? site.productId(url) : null;
    return {
      site: site.id,
      siteName: site.name,
      pageType,
      productKey: productId ? `${site.id}:${productId}` : null,
      title: pageType === 'product' ? text(site.sel.title).slice(0, 200) : '',
      breadcrumb: pageType === 'product' ? text(site.sel.breadcrumb).replace(/\s+/g, ' ').slice(0, 200) : '',
      price: pageType === 'product' ? parsePrice(text(site.sel.price)) : null,
      cartTotal: pageType === 'cart' || pageType === 'checkout' ? parsePrice(text(site.sel.cartTotal)) : null,
    };
  }

  // ---- Page changes -----------------------------------------------------
  async function onPage(isRetry = false) {
    const thisVisit = ++visit;
    removeBanner();
    closeDialog();
    state = null;
    pending = null;
    pageType = site.pageType(new URL(location.href));

    if (pageType === 'confirmation') return onConfirmation();
    if (pageType === 'browse') return; // casual browsing: stay silent

    context = readContext();
    // Sometimes the title or price isn't on the page yet. Look once more in a bit.
    if (pageType === 'product' && !isRetry && (!context.title || !context.price)) {
      setTimeout(() => {
        if (thisVisit !== visit || document.getElementById(DIALOG_ID)) return;
        const again = readContext();
        if (again.title !== context.title || again.price !== context.price) onPage(true);
      }, 1500);
    }

    pending = send({ type: 'PAGE_CONTEXT', context });
    const res = await pending;
    if (thisVisit !== visit) return;
    pending = null;
    if (!res?.ok) return;
    state = res.result;
    if (pageType === 'product' && state.interruptShopping && !bannerDismissed) showBanner();
  }

  function onConfirmation() {
    const flag = `bc-logged:${location.pathname}${location.search}`;
    if (sessionStorage.getItem(flag)) return; // reload of the same confirmation
    sessionStorage.setItem(flag, '1');
    send({ type: 'PURCHASE_COMPLETED', site: site.id, siteName: site.name });
  }

  // Same product or same path means same page. Amazon adds things like ?th=1 to
  // the URL after loading, and that shouldn't reset anything.
  function keyOf(url) {
    const type = site.pageType(url);
    return `${type}:${(type === 'product' && site.productId(url)) || url.pathname}`;
  }

  function checkPage(delay) {
    const key = keyOf(new URL(location.href));
    if (key === pageKey) return;
    pageKey = key;
    if (delay) setTimeout(onPage, delay); // let the new page render
    else onPage();
  }


  // ---- Holding clicks ---------------------------------------------------
  // Returns 'add' for Add to cart / Buy now, 'order' for Place order, null for anything else.
  function clickKind(target) {
    if (!target?.closest) return null;
    if (target.closest(site.sel.addToCart)) return 'add';
    if (target.closest(site.sel.placeOrder)) return 'order';
    // Amazon changes its ids a lot, so also check the button text.
    const button = target.closest('input[type=submit], input[type=button], button, a, [role=button]');
    for (const node of [button, target.closest('.a-button')]) {
      const label = (node?.value || node?.getAttribute?.('aria-label') || node?.textContent || '').trim();
      if (/^(add to cart|buy now)$/i.test(label)) return 'add';
      if (/^place (your )?order/i.test(label)) return 'order';
    }
    return null;
  }

  document.addEventListener(
    'click',
    (e) => {
      if (replaying) return;
      const kind = clickKind(e.target);
      if (kind === 'add' ? pageType !== 'product' : kind === 'order' ? pageType !== 'checkout' : true) return;

      // Should this click get a dialog? Only answerable once state is in.
      const wanted = () => !!state &&
        (kind === 'add' ? state.interruptShopping && state.match.matched : state.interruptCheckout);
      if (state ? !wanted() : !pending) return;

      // Stop the click here. If they confirm we click the same button again.
      e.preventDefault();
      e.stopImmediatePropagation();
      const target = e.target;
      const label = /buy now/i.test(target.value || target.closest('.a-button')?.textContent || '') ? 'Buy now' : null;
      const replay = () => {
        replaying = true;
        try { target.click(); } finally { replaying = false; }
      };
      const proceed = () => {
        if (kind === 'add') send({ type: 'FLAG_ITEM', title: context.title, price: context.price, productKey: context.productKey });
        replay();
      };
      const open = () => {
        if (kind === 'add') showAddDialog(target, label ?? 'Add to cart', proceed);
        else showOrderDialog(target, proceed);
      };
      if (state) return open();

      // They clicked before the worker answered. Hold the click until it does,
      // then either ask or let it through.
      const thisVisit = visit;
      pending.then(() => setTimeout(() => {
        if (thisVisit !== visit) return;
        if (wanted()) open();
        else replay();
      }, 0));
    },
    true // capture, so this runs before Amazon's own click handlers
  );

  // ---- Shared look ------------------------------------------------------
  // Same colors as the popup.
  const THEME = `
    * { box-sizing: border-box; }
    .eyebrow { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: #5a6474; }
    .muted { color: #5a6474; font-size: 13px; }
    button { font: inherit; font-size: 13px; padding: 7px 14px; border-radius: 8px; cursor: pointer;
      border: 1px solid #16805c; background: #16805c; color: #fff; }
    button.plain { background: #f7fafc; color: #1a202c; border-color: #cbd5e0; }
    button.plain:hover { background: #edf2f7; }
    button:disabled { background: #a8b3c2; border-color: #a8b3c2; cursor: default; }
    button:focus-visible { outline: 2px solid #16805c; outline-offset: 2px; }
  `;
  const COLORS = { ok: '#16805c', caution: '#b26a00', over: '#c0392b', unset: '#4a5568' };

  // ---- 1. Budget banner on product pages --------------------------------
  const BANNER_ID = 'finance-bro-banner';

  function removeBanner() {
    document.getElementById(BANNER_ID)?.remove();
  }

  function showBanner() {
    removeBanner();
    const b = state.budget;
    const price = context.price;
    let tone = 'ok';
    let headline;
    let detail = '';

    if (!b.isSet) {
      tone = 'unset';
      headline = 'No budget set yet.';
      detail = "Add one in the Finance Bro popup, under Budget, to see what's left while you shop.";
    } else {
      headline = b.remaining >= 0
        ? `You have ${money(b.remaining)} left in your ${b.cadence} budget.`
        : `You're ${money(b.remaining)} over your ${b.cadence} budget.`;
      if (b.remaining < 0) tone = 'over';
      if (price) {
        const after = b.remaining - price;
        detail = after >= 0
          ? `This item would leave you ${money(after)} ${b.period}.`
          : `This item would put you ${money(after)} over ${b.period}.`;
        if (after < 0) tone = 'over';
        else if (b.remaining > 0 && price / b.remaining > 0.5) tone = 'caution';
      }
    }

    const host = el('div', { id: BANNER_ID });
    const root = host.attachShadow({ mode: 'closed' });
    const style = el('style', {
      textContent: `
        :host { all: initial; display: block; position: sticky; top: 0; z-index: 2147483000; }
        ${THEME}
        .banner { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 18px;
          background: #fff; color: #1a202c; font: 14px/1.45 system-ui, sans-serif;
          border-left: 5px solid ${COLORS[tone]}; border-bottom: 1px solid #e2e8f0; box-shadow: 0 2px 10px rgba(0,0,0,.08); }
        strong { display: block; font-weight: 650; }
        .actions { display: flex; gap: 8px; flex: none; }
      `,
    });

    const dismiss = () => { bannerDismissed = true; removeBanner(); };
    const leave = () => {
      bannerDismissed = true;
      if (history.length > 1) history.back();
      else location.href = '/';
    };

    root.append(style,
      el('div', { className: 'banner', role: 'status' },
        el('div', {},
          el('p', { className: 'eyebrow', textContent: 'Finance Bro' }),
          el('strong', { textContent: headline }),
          detail && el('span', { className: 'muted', textContent: detail })),
        el('div', { className: 'actions' },
          el('button', { className: 'plain', textContent: 'Leave page', onclick: leave }),
          el('button', { textContent: 'Got it', onclick: dismiss }))));
    document.body.prepend(host);
  }

  // ---- 2 and 3. "Are you sure?" dialog -----------------------------------
  const DIALOG_ID = 'finance-bro-dialog';
  const NUDGE_WAIT_MS = 10000; // hide the "thinking" line after this long
  let countdown = null;
  let returnFocusTo = null;
  let openNudge = null; // requestId for the open dialog's nudge
  let openNudgeId = null; // the backend's id for it, once we have it
  const CHAT_MAX_MESSAGES = 30; // backend limit per request

  // outcome is one of the backend's values: declined, proceeded or dismissed.
  function closeDialog(outcome = 'dismissed') {
    clearInterval(countdown);
    countdown = null;
    const host = document.getElementById(DIALOG_ID);
    if (!host) return;
    host.remove();
    if (openNudge) send({ type: 'NUDGE_OUTCOME', requestId: openNudge, nudgeId: openNudgeId, outcome });
    openNudge = null;
    openNudgeId = null;
    returnFocusTo?.focus?.();
    returnFocusTo = null;
  }

  // Gets the nudge from the backend and puts it in `box` when it shows up.
  // The dialog doesn't wait for it.
  function loadNudge(box, chatBox, payload) {
    const requestId = crypto.randomUUID();
    openNudge = requestId;
    box.className = 'nudge waiting';
    box.textContent = 'Finance Bro is thinking…';
    const giveUp = setTimeout(() => { if (openNudge === requestId) box.hidden = true; }, NUDGE_WAIT_MS);

    send({ type: 'NUDGE', requestId, site: location.hostname, pageUrl: location.origin + location.pathname, ...payload })
      .then((res) => {
        clearTimeout(giveUp);
        if (openNudge !== requestId) return; // dialog's already closed
        const nudge = res?.ok ? res.result : null;
        if (nudge?.nudgeId) {
          openNudgeId = nudge.nudgeId;
          startChat(chatBox, nudge.nudgeId, requestId);
        }
        if (!nudge?.show) { box.hidden = true; return; }
        box.className = 'nudge';
        box.hidden = false;
        box.replaceChildren(el('strong', { textContent: nudge.headline }), nudge.message);
      });
  }

  // Chat about the nudge. The backend doesn't store anything, so we keep the
  // messages here and send all of them each time. They're gone when the dialog closes.
  function startChat(chatBox, nudgeId, requestId) {
    const messages = []; // { role: 'user' | 'assistant', content }
    const thread = el('div', { className: 'thread', role: 'log', ariaLabel: 'Chat with Finance Bro' });
    const input = el('input', { type: 'text', maxLength: 2000, placeholder: 'Ask Finance Bro about this…', autocomplete: 'off',
      ariaLabel: 'Message Finance Bro' });
    const sendBtn = el('button', { className: 'plain', textContent: 'Send' });
    const note = el('p', { className: 'note', role: 'alert' });
    const form = el('form', {}, input, sendBtn);

    const bubble = (role, content) => {
      const node = el('p', { className: `msg ${role}`, textContent: content });
      thread.append(node);
      thread.scrollTop = thread.scrollHeight;
      return node;
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const content = input.value.trim();
      if (!content || input.disabled) return;
      note.textContent = '';
      messages.push({ role: 'user', content });
      const mine = bubble('user', content);
      const waiting = bubble('assistant pending', 'Typing…');
      input.value = '';
      input.disabled = sendBtn.disabled = true;

      const res = await send({ type: 'NUDGE_CHAT', nudgeId, messages });
      if (openNudge !== requestId) return; // dialog's already closed
      waiting.remove();
      input.disabled = sendBtn.disabled = false;

      if (res?.ok && res.result?.reply) {
        messages.push({ role: 'assistant', content: res.result.reply });
        bubble('assistant', res.result.reply);
      } else {
        // Take the message back out so they can try again.
        messages.pop();
        mine.remove();
        input.value = content;
        note.textContent = "Couldn't get a reply. Try again in a bit.";
      }
      // Next send would be one more message, and the backend caps the list.
      if (messages.length + 1 > CHAT_MAX_MESSAGES) {
        input.disabled = sendBtn.disabled = true;
        input.placeholder = "That's the limit for this chat.";
      } else {
        input.focus();
      }
    });

    chatBox.replaceChildren(thread, form, note);
    chatBox.hidden = false;
  }

  // lines: the paragraphs under the heading, each { text, muted }.
  // coolOff: seconds before the confirm button unlocks. 0 means no timer.
  // nudge: what to send the backend for its message. null skips it.
  function showDialog({ eyebrow, heading, lines, cancelLabel, confirmLabel, coolOff, onConfirm, onCancel, trigger, nudge }) {
    closeDialog();
    returnFocusTo = trigger;

    const host = el('div', { id: DIALOG_ID });
    const root = host.attachShadow({ mode: 'closed' });
    const style = el('style', {
      textContent: `
        :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; }
        ${THEME}
        .backdrop { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px;
          background: rgba(26,32,44,.45); font: 14px/1.5 system-ui, sans-serif; color: #1a202c; }
        .card { width: 400px; max-width: 100%; padding: 20px 22px; border-radius: 12px; background: #fff;
          border-top: 5px solid #16805c; box-shadow: 0 16px 50px rgba(0,0,0,.3); }
        h2 { margin: 0 0 10px; font-size: 18px; line-height: 1.3; }
        p { margin: 0 0 8px; }
        .nudge { margin: 0 0 10px; padding: 10px 12px; border-radius: 8px; background: #f0f7f4; }
        .nudge strong { display: block; }
        .nudge.waiting { background: none; padding: 0; color: #5a6474; font-size: 13px; }
        .chat { margin-top: 12px; }
        .thread { max-height: 170px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
        .thread:not(:empty) { margin-bottom: 8px; }
        .msg { margin: 0; padding: 7px 10px; border-radius: 10px; max-width: 88%; font-size: 13px; overflow-wrap: anywhere; }
        .msg.user { align-self: flex-end; background: #edf2f7; }
        .msg.assistant { align-self: flex-start; background: #f0f7f4; }
        .msg.pending { color: #5a6474; }
        .chat form { display: flex; gap: 6px; }
        .chat input { flex: 1; min-width: 0; font: inherit; font-size: 13px; padding: 7px 10px; border: 1px solid #cbd5e0;
          border-radius: 8px; color: #1a202c; background: #fff; }
        .chat input:focus-visible { outline: 2px solid #16805c; outline-offset: 1px; }
        .chat .note { margin: 6px 0 0; font-size: 12px; color: #c0392b; }
        .chat .note:empty { display: none; }
        .cooloff { margin-top: 12px; font-weight: 600; }
        .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
      `,
    });

    const cancel = el('button', { className: 'plain', textContent: cancelLabel, onclick: () => { closeDialog('declined'); onCancel?.(); } });
    const confirm = el('button', {
      textContent: confirmLabel,
      onclick: () => { closeDialog('proceeded'); onConfirm(); },
    });
    const coolOffLine = coolOff > 0 ? el('p', { className: 'cooloff' }) : null;
    const nudgeBox = nudge ? el('p', { ariaLive: 'polite' }) : null;
    const chatBox = nudge ? el('div', { className: 'chat', hidden: true }) : null;

    const card = el('div', { className: 'card', role: 'dialog', ariaModal: 'true', ariaLabel: heading },
      el('p', { className: 'eyebrow', textContent: eyebrow }),
      el('h2', { textContent: heading }),
      nudgeBox,
      ...lines.map((l) => el('p', { className: l.muted ? 'muted' : '', textContent: l.text })),
      chatBox,
      coolOffLine,
      el('div', { className: 'actions' }, cancel, confirm));

    if (coolOff > 0) {
      let left = coolOff;
      const tick = () => {
        if (left > 0) {
          confirm.disabled = true;
          confirm.textContent = `${confirmLabel} (${left})`;
          coolOffLine.textContent = `Cool-off: ${left} second${left === 1 ? '' : 's'} to think it over.`;
        } else {
          clearInterval(countdown);
          confirm.disabled = false;
          confirm.textContent = confirmLabel;
          coolOffLine.textContent = "Cool-off done. It's your call.";
        }
        left--;
      };
      tick();
      countdown = setInterval(tick, 1000);
    }

    // Keep typing in the chat box away from Amazon's keyboard shortcuts.
    for (const type of ['keypress', 'keyup']) card.addEventListener(type, (e) => e.stopPropagation());

    // Escape closes it. Tab stays inside the dialog.
    card.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return closeDialog('dismissed');
      if (e.key !== 'Tab') return;
      const stops = [...card.querySelectorAll('button, input')].filter((n) => !n.disabled && !n.closest('[hidden]'));
      const i = stops.indexOf(root.activeElement);
      e.preventDefault();
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    });

    const backdrop = el('div', { className: 'backdrop' }, card);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeDialog('dismissed'); });
    root.append(style, backdrop);
    document.documentElement.append(host);
    cancel.focus();
    if (nudge) loadNudge(nudgeBox, chatBox, nudge);
  }

  function showAddDialog(trigger, confirmLabel, onConfirm) {
    const b = state.budget;
    const price = context.price;
    const lines = [];

    if (b.isSet && price) {
      const after = b.remaining - price;
      lines.push({
        text: after >= 0
          ? `You'd have ${money(after)} left ${b.period}.`
          : `This would put you ${money(after)} over your ${b.cadence} budget.`,
      });
    } else if (b.isSet) {
      lines.push({ text: `You have ${money(b.remaining)} left ${b.period}.` });
    }
    lines.push({ text: `Your goals mention "${state.match.term}".`, muted: true });
    if (state.insight?.rating === 'high') {
      lines.push({ text: `The price is above its usual ${money(state.insight.avg)}.`, muted: true });
    }

    showDialog({
      eyebrow: state.goalTitle ? `Goal: ${state.goalTitle}` : 'Finance Bro',
      heading: `Do you really want to buy "${shorten(context.title || 'this item')}"?`,
      lines,
      cancelLabel: 'Never mind',
      confirmLabel,
      coolOff: state.coolOffPurchase ? state.coolOffSeconds : 0,
      onConfirm,
      trigger,
      nudge: state.aiNudges && context.title && price ? { kind: 'product', title: context.title, price } : null,
      // Never mind counts as a skip on the Trends tab.
      onCancel: () => send({ type: 'SKIP_ITEM', productKey: context.productKey, title: context.title, price }),
    });
  }

  function showOrderDialog(trigger, onConfirm) {
    const b = state.budget;
    const total = parsePrice(text(site.sel.cartTotal)) ?? state.cartTotal; // read it again, the total can load late
    const lines = [];
    let heading = 'Ready to place this order?';

    if (total && b.isSet) {
      heading = b.remaining > 0 ? `${money(total)} of your ${money(b.remaining)} left` : `${money(total)} on top of a spent budget`;
      const after = b.spent + total;
      lines.push({
        text: `Your spending ${b.period} would go from ${money(b.spent)} to ${money(after)} (budget ${money(b.total)}).` +
          (after > b.total ? ` That's ${money(after - b.total)} over.` : ''),
      });
    } else if (total) {
      heading = `Order total: ${money(total)}`;
      lines.push({ text: 'Set a budget in the Finance Bro popup to see how this fits.', muted: true });
    } else if (b.isSet) {
      lines.push({ text: `You have ${money(b.remaining)} left ${b.period}.` });
    }
    if (state.flagged.length) {
      lines.push({ text: `Matches your goals: ${state.flagged.map((t) => shorten(t, 40)).join(', ')}.`, muted: true });
    }

    showDialog({
      eyebrow: 'Before you check out',
      heading,
      lines,
      cancelLabel: 'Not now',
      confirmLabel: 'Place order',
      coolOff: state.coolOffCheckout ? state.coolOffSeconds : 0,
      onConfirm,
      trigger,
      nudge: state.aiNudges && total ? { kind: 'checkout', total } : null,
    });
  }

  // ---- Start ---------------------------------------------------------------
  // This has to stay at the bottom, after everything above is defined.
  // Set up right away so a quick click on Add to cart still gets caught. Then
  // check every second, because Amazon sometimes changes pages without reloading.
  checkPage(0);
  setInterval(() => checkPage(800), 1000);
})();
