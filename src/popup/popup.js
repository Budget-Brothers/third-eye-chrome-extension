import { get, update } from '../lib/storage.js';
import { parseGoals } from '../lib/goals.js';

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
      el('p', { textContent: 'No budget yet. Set one in the Budget tab to start getting advice while you shop.' }));
  } else {
    $('overview').replaceChildren(
      el('div', { className: 'big', textContent: money(s.remaining) }),
      el('div', { className: 'muted', textContent: `left of ${money(s.total)} ${s.period} · ${s.daysLeft} days to go` }),
      bar(s.spent / s.total, s.remaining < 0));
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

// ---- Tabs ---------------------------------------------------------------
function showTab(name) {
  for (const tab of document.querySelectorAll('[role=tab]')) {
    const selected = tab.id === `tab-${name}`;
    tab.setAttribute('aria-selected', selected);
    $(tab.getAttribute('aria-controls')).hidden = !selected;
  }
}
for (const tab of document.querySelectorAll('[role=tab]')) {
  tab.onclick = () => {
    showTab(tab.id.slice(4));
    if (tab.id === 'tab-trends') renderTrends(); // numbers may have changed since the popup opened
  };
}

// ---- Trends tab ---------------------------------------------------------
const whole = (n) => `$${Math.round(n).toLocaleString()}`;

async function renderTrends() {
  const t = await call('GET_TRENDS');
  $('spentLabel').textContent = `Spent ${t.period}`;
  $('spentValue').textContent = whole(t.spent);
  $('skippedValue').textContent = whole(t.skipped);

  // One bar per day, tallest day fills the chart. Days with no spending get a thin stub.
  const max = Math.max(...t.days.map((d) => d.amount), 1);
  $('chart').replaceChildren(...t.days.map((d) => {
    const col = el('div', { className: 'col' });
    col.style.height = d.amount > 0 ? `${Math.max(4, (d.amount / max) * 78)}%` : '2px';
    return el('div', { className: d.isToday ? 'day today' : 'day', title: `${d.label}: ${money(d.amount)}` },
      d.amount > 0 ? el('span', { className: 'value', textContent: whole(d.amount) }) : '',
      col);
  }));
  $('chartDays').replaceChildren(
    ...t.days.map((d) => el('span', { className: d.isToday ? 'today' : '', textContent: d.isToday ? 'Today' : d.label })));
  $('chartText').textContent =
    `Spending for the last 7 days: ${t.days.map((d) => `${d.label} ${money(d.amount)}`).join(', ')}.`;
  $('last7').textContent = whole(t.last7Total);

  $('skippedList').replaceChildren(
    ...(t.skippedItems.length
      ? [
          ...t.skippedItems.map((s) =>
            el('p', { className: 'skip' },
              el('strong', { textContent: `${s.title} set aside`, title: s.title }),
              el('span', { className: 'muted', textContent: `${money(s.price)} · not added to spending` }))),
          ...(t.skippedCount > t.skippedItems.length
            ? [el('p', { className: 'muted', textContent: `And ${t.skippedCount - t.skippedItems.length} more ${t.period}.` })]
            : []),
        ]
      : [el('p', { className: 'muted skip', textContent: `Nothing skipped ${t.period}. Items you say "Never mind" to show up here.` })]));
}

// ---- Budget tab ---------------------------------------------------------
// Whole dollars only: digits, optional commas, nothing else. Returns null if invalid.
function parseAmount(text) {
  const clean = text.replace(/,/g, '').trim();
  if (!/^\d+$/.test(clean)) return null;
  const n = Number(clean);
  return n > 0 && n <= 1e6 ? n : null;
}

function showAmountError(message) {
  $('amountError').textContent = message;
  $('amountBox').classList.toggle('invalid', !!message);
  $('amount').setAttribute('aria-invalid', !!message);
}

// Shows which categories the goal text picked up, so you can tell if it'll do anything.
function showGoalMatches() {
  const text = $('goalText').value.trim();
  const ids = parseGoals(text).map((g) => g.id);
  $('goalMatches').textContent = !text
    ? ''
    : ids.length
      ? `Finance Bro will check in before you buy: ${ids.join(', ')}.`
      : 'No shop categories match yet, so only items with your exact words in the title get checked. Try words like "gadgets", "clothes" or "novelty".';
}
$('goalText').oninput = showGoalMatches;

async function loadBudget() {
  const b = await get('budget');
  $('goalTitle').value = b.goalTitle;
  $('goalText').value = b.goalText;
  showGoalMatches();
  const amount = b.amount || b.monthlyTotal; // carry over a budget set before this tab existed
  $('amount').value = amount > 0 ? amount : '';
  const cadence = b.amount > 0 ? b.cadence : 'monthly';
  $('panel-budget').querySelector(`input[value=${cadence}]`).checked = true;
}

// Clear the error as soon as the user starts fixing it.
$('amount').oninput = () => showAmountError('');

$('panel-budget').onsubmit = async (e) => {
  e.preventDefault();
  const amount = parseAmount($('amount').value);
  if (amount === null) {
    showAmountError('Enter a whole-dollar amount above 0.');
    $('amount').focus();
    return;
  }
  await update('budget', (b) => ({
    ...b,
    goalTitle: $('goalTitle').value.trim(),
    goalText: $('goalText').value.trim(),
    amount,
    cadence: $('panel-budget').querySelector('input[name=cadence]:checked').value,
  }));
  $('budgetStatus').textContent = 'Budget saved.';
  setTimeout(() => ($('budgetStatus').textContent = ''), 2000);
  render(); // refresh Home with the new numbers
};

// ---- Settings tab -------------------------------------------------------
// Each switch names its storage field in data-setting. A timer also names the
// interrupt it depends on in data-needs, and is disabled while that is off.
const switches = [...document.querySelectorAll('[data-setting]')];

function applyDependencies() {
  for (const box of switches) {
    if (box.dataset.needs) box.disabled = !document.querySelector(`[data-setting=${box.dataset.needs}]`).checked;
  }
}

async function loadSettings() {
  const s = await get('settings');
  for (const box of switches) box.checked = s[box.dataset.setting];
  for (const n of document.querySelectorAll('.seconds')) n.textContent = s.coolOffSeconds;
  applyDependencies();
}

// Save on every change. A disabled timer keeps its own value, so turning the
// interrupt back on restores what the user had before.
for (const box of switches) {
  box.onchange = async () => {
    applyDependencies();
    await update('settings', (s) => ({ ...s, [box.dataset.setting]: box.checked }));
  };
}

render().catch((err) => { $('status').textContent = err.message; });
loadBudget();
loadSettings();
