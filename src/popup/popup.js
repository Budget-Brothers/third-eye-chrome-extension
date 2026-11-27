const $ = (id) => document.getElementById(id);
const money = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`;

async function call(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res?.ok) throw new Error(res?.error ?? 'No response from background worker');
  return res.result;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function bar(fraction, over) {
  const fill = el('i');
  fill.style.width = `${Math.min(100, Math.max(0, fraction * 100))}%`;
  if (over) fill.style.background = 'var(--bad)';
  else if (fraction > 0.8) fill.style.background = 'var(--warn)';
  return el('div', { className: 'bar' }, fill);
}

async function render() {
  const s = await call('GET_SUMMARY');

  if (!s.isSet) {
    $('overview').replaceChildren(
      el('p', { textContent: 'No monthly budget yet. Set one to start getting advice while you shop.' }));
  } else {
    $('overview').replaceChildren(
      el('div', { className: 'big', textContent: money(s.remaining) }),
      el('div', { className: 'muted', textContent: `left of ${money(s.monthlyTotal)} · ${s.daysLeft} days to go` }),
      bar(s.spent / s.monthlyTotal, s.remaining < 0));
  }

  $('categories').replaceChildren(
    ...s.categories.flatMap((c) => [
      el('div', { className: 'row' },
        el('span', { textContent: c.name }),
        el('span', { textContent: c.limit > 0 ? `${money(c.spent)} / ${money(c.limit)}` : money(c.spent) })),
      ...(c.limit > 0 ? [bar(c.spent / c.limit, c.spent > c.limit)] : []),
    ]));

  $('addCategory').replaceChildren(...s.categories.map((c) => el('option', { textContent: c.name })));

  $('recent').replaceChildren(
    ...(s.recent.length
      ? s.recent.map((t) =>
          el('div', { className: 'row' },
            el('span', { textContent: `${new Date(t.date).toLocaleDateString()} · ${t.merchant}`, title: t.note ?? '' }),
            el('span', { textContent: money(t.amount), className: t.amount < 0 ? 'refund' : '' })))
      : [el('p', { className: 'muted', textContent: 'No purchases recorded yet.' })]));
}

$('openOptions').onclick = () => chrome.runtime.openOptionsPage();

$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const question = $('question').value.trim();
  if (!question) return;
  $('answer').textContent = 'Thinking…';
  try {
    $('answer').textContent = (await call('CHAT', { question })).text;
  } catch (err) {
    $('answer').textContent = err.message;
  }
};

$('addForm').onsubmit = async (e) => {
  e.preventDefault();
  await call('ADD_TRANSACTION', {
    transaction: {
      merchant: $('addMerchant').value.trim(),
      amount: Number($('addAmount').value),
      category: $('addCategory').value,
      source: 'manual',
    },
  });
  e.target.reset();
  render();
};

$('snooze').onclick = async () => {
  await call('SNOOZE', { minutes: 60 });
  $('status').textContent = 'Shopping advice snoozed for 1 hour.';
};

$('syncGmail').onclick = async () => {
  $('status').textContent = 'Syncing Gmail…';
  try {
    const r = await call('GMAIL_SYNC');
    $('status').textContent = r.skipped
      ? 'Gmail is not connected — connect it in Settings.'
      : `Scanned ${r.scanned} new emails, added ${r.added} transactions.`;
    render();
  } catch (err) {
    $('status').textContent = `Gmail sync failed: ${err.message}`;
  }
};

render().catch((err) => { $('status').textContent = err.message; });
