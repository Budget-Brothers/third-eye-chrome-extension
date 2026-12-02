import { get, set, update, resetAll } from '../lib/storage.js';

const $ = (id) => document.getElementById(id);
const SITES = [['amazon', 'Amazon']]; // keep in sync with content/sites.js

function categoryRow(name = '', limit = 0) {
  const row = document.createElement('div');
  row.className = 'cat';
  const nameInput = Object.assign(document.createElement('input'), { type: 'text', value: name, placeholder: 'Category' });
  const limitInput = Object.assign(document.createElement('input'), { type: 'number', min: 0, step: 1, value: limit });
  const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: 'Remove' });
  remove.onclick = () => row.remove();
  row.append(nameInput, limitInput, remove);
  return row;
}

async function load() {
  const [budget, settings, gmail] = await Promise.all([get('budget'), get('settings'), get('gmail')]);

  // Same two fields as the popup's Budget tab.
  const amount = budget.amount || budget.monthlyTotal;
  $('amount').value = amount > 0 ? amount : '';
  $('cadence').value = budget.amount > 0 ? budget.cadence : 'monthly';
  $('amountError').textContent = '';
  const s = (await chrome.runtime.sendMessage({ type: 'GET_SUMMARY' }))?.result;
  $('budgetLeft').textContent = !s?.isSet
    ? 'No overall budget yet.'
    : s.remaining >= 0
      ? `$${s.remaining.toFixed(2)} left of $${s.total.toFixed(2)} ${s.period}.`
      : `$${(-s.remaining).toFixed(2)} over your $${s.total.toFixed(2)} budget ${s.period}.`;

  $('categories').replaceChildren(...Object.entries(budget.categories).map(([n, l]) => categoryRow(n, l)));

  $('aiEndpoint').value = settings.aiEndpoint;
  $('sites').replaceChildren(
    ...SITES.map(([id, name]) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: id });
      box.checked = !settings.disabledSites.includes(id);
      label.append(box, ` ${name}`);
      return label;
    }));

  $('gmailStatus').textContent = gmail.connected
    ? `Connected (read-only). Last sync: ${gmail.lastSync ? new Date(gmail.lastSync).toLocaleString() : 'never'}.`
    : 'Not connected. Connecting lets the extension read order confirmations and refunds (read-only access).';
  $('gmailToggle').textContent = gmail.connected ? 'Disconnect Gmail' : 'Connect Gmail';
  $('gmailToggle').onclick = async () => {
    const res = await chrome.runtime.sendMessage({ type: gmail.connected ? 'GMAIL_DISCONNECT' : 'GMAIL_CONNECT' });
    if (!res?.ok) $('gmailStatus').textContent = `Gmail error: ${res?.error}. Check the OAuth client id in manifest.json.`;
    else load();
  };
}

$('addCategory').onclick = () => $('categories').append(categoryRow());

$('save').onclick = async () => {
  // Blank means no budget. Anything else has to be whole dollars.
  const typed = $('amount').value.replace(/,/g, '').trim();
  if (typed && !(/^\d+$/.test(typed) && Number(typed) > 0 && Number(typed) <= 1e6)) {
    $('amountError').textContent = 'Enter a whole-dollar amount above 0, or leave it blank for no budget.';
    $('amount').focus();
    return;
  }
  const amount = Number(typed) || 0;

  const categories = {};
  for (const row of $('categories').children) {
    const [name, limit] = row.querySelectorAll('input');
    if (name.value.trim()) categories[name.value.trim()] = Math.max(0, Number(limit.value) || 0);
  }
  if (!('Other' in categories)) categories.Other = 0; // fallback bucket for uncategorized purchases
  await update('budget', (b) => ({ ...b, categories, amount, cadence: $('cadence').value, monthlyTotal: 0 })); // keep the goal fields

  const settings = await get('settings');
  await set('settings', {
    ...settings,
    aiEndpoint: $('aiEndpoint').value.trim(),
    disabledSites: [...$('sites').querySelectorAll('input')].filter((b) => !b.checked).map((b) => b.value),
  });

  $('saved').textContent = 'Saved.';
  setTimeout(() => ($('saved').textContent = ''), 2000);
  load();
};

$('reset').onclick = async () => {
  if (!confirm('Erase your budget, transactions, price history and settings?')) return;
  await resetAll();
  load();
};

load();
