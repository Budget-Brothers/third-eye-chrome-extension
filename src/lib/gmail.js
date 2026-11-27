// Feature 5: Gmail purchase tracking (read-only scope).
// Requires a real OAuth client id in manifest.json — see README.
import { get, update } from './storage.js';
import { addTransaction } from './budget.js';
import { categorize } from './categorize.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const QUERY =
  'newer_than:35d {subject:"order confirmation" subject:"your order" subject:receipt subject:refund subject:"order confirmed"}';

async function getToken(interactive) {
  const r = await chrome.identity.getAuthToken({ interactive });
  const token = typeof r === 'string' ? r : r?.token;
  if (!token) throw new Error('Gmail authorization failed');
  return token;
}

async function api(token, path) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) await chrome.identity.removeCachedAuthToken({ token });
  if (!res.ok) throw new Error(`Gmail API ${res.status}`);
  return res.json();
}

export async function connect() {
  await getToken(true);
  await update('gmail', (g) => ({ ...g, connected: true }));
}

export async function disconnect() {
  try {
    const token = await getToken(false);
    await chrome.identity.removeCachedAuthToken({ token });
    await fetch(`https://oauth2.googleapis.com/revoke?token=${token}`, { method: 'POST' });
  } catch { /* already signed out */ }
  await update('gmail', () => ({ connected: false, lastSync: 0, seenIds: [] }));
}

function decode(data = '') {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function bodyText(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) return decode(payload.body.data);
  const parts = (payload.parts ?? []).map(bodyText).filter(Boolean);
  if (parts.length) return parts.join('\n');
  if (payload.mimeType === 'text/html' && payload.body?.data) return decode(payload.body.data).replace(/<[^>]+>/g, ' ');
  return '';
}

/** Turn one Gmail message into a transaction, or null if it is not a receipt. */
export function parseReceipt(msg) {
  const header = (name) => msg.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
  const subject = header('subject');
  const from = header('from');
  const text = `${subject}\n${msg.snippet ?? ''}\n${bodyText(msg.payload)}`;

  const total =
    text.match(/(?:order total|grand total|total charged|refund (?:total|amount)|total)[^$\d]{0,40}\$\s?([\d,]+\.\d{2})/i) ??
    text.match(/\$\s?([\d,]+\.\d{2})/);
  if (!total) return null;

  const isRefund = /refund/i.test(subject);
  const amount = Number(total[1].replace(/,/g, ''));
  const merchant = (from.match(/^"?([^"<]+?)"?\s*</)?.[1] ?? from.match(/@([\w-]+)\./)?.[1] ?? 'Unknown').trim();
  const orderId = text.match(/order\s*(?:#|number|no\.?|id)?[:\s#]*([A-Z0-9]{3}-?[A-Z0-9-]{5,})/i)?.[1];

  return {
    id: `gmail:${msg.id}`,
    date: Number(msg.internalDate) || Date.now(),
    merchant,
    amount: isRefund ? -amount : amount,
    type: isRefund ? 'refund' : 'purchase',
    category: categorize(`${merchant} ${subject}`),
    source: 'gmail',
    orderId,
    note: subject.slice(0, 120),
  };
}

/** Fetch new receipt emails and record them. Returns counts. */
export async function sync({ interactive = false } = {}) {
  const state = await get('gmail');
  if (!state.connected) return { added: 0, scanned: 0, skipped: 'not connected' };

  const token = await getToken(interactive);
  const list = await api(token, `/messages?maxResults=50&q=${encodeURIComponent(QUERY)}`);
  const seen = new Set(state.seenIds);
  const fresh = (list.messages ?? []).filter((m) => !seen.has(m.id));

  let added = 0;
  for (const { id } of fresh) {
    const msg = await api(token, `/messages/${id}?format=full`);
    const tx = parseReceipt(msg);
    if (tx && (await addTransaction(tx)).added) added++;
    seen.add(id);
  }
  await update('gmail', (g) => ({ ...g, lastSync: Date.now(), seenIds: [...seen].slice(-1000) }));
  return { added, scanned: fresh.length };
}
