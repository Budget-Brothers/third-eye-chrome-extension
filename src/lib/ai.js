// Feature 3: AI financial companion.
//
// If settings.aiEndpoint is set, requests are POSTed there as
//   { kind: 'advice' | 'chat', context: {...}, question?: string }
// and the response must be JSON: { text: string }.
// Put the model call and its API key on that server — never ship a key inside
// the extension. With no endpoint, the rule-based fallback below is used, so
// the extension works end to end out of the box.
import { get } from './storage.js';

const $ = (n) => `$${Math.abs(n).toFixed(2)}`;

async function callBackend(body) {
  const { aiEndpoint } = await get('settings');
  if (!aiEndpoint) return null;
  try {
    const res = await fetch(aiEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`AI endpoint returned ${res.status}`);
    return (await res.json()).text ?? null;
  } catch (err) {
    console.warn('[FinanceBro] AI endpoint failed, using fallback:', err);
    return null;
  }
}

const HEADLINES = {
  unset: 'Set a budget to get advice',
  ok: 'Fits your budget',
  caution: 'A big bite of your budget',
  over: 'This goes over budget',
};

function fallbackAdvice({ product, evaluation: e, insight }) {
  const parts = [];
  if (e.verdict === 'unset') {
    parts.push('Add your budget in the Budget tab and I can tell you how this purchase fits.');
  } else {
    const scope = e.limitedBy === 'category' ? `${e.category} budget` : `${e.cadence} budget`;
    if (e.verdict === 'over') {
      parts.push(`${$(e.amount)} would put you ${$(e.remainingAfter)} over your ${scope}.`);
    } else {
      parts.push(
        `${$(e.amount)} is ${Math.round(e.shareOfAvailable * 100)}% of what is left in your ${scope}, leaving ${$(e.remainingAfter)}.`
      );
    }
    if (e.overallRemainingAfter >= 0 && e.cadence !== 'daily') {
      parts.push(`That works out to about ${$(e.perDayAfter)} a day for the ${e.daysLeft} days left ${e.period}.`);
    }
  }
  if (insight?.available) {
    if (insight.rating === 'high') parts.push(`The price is above its usual ${$(insight.avg)} — waiting may pay off.`);
    if (insight.rating === 'good') parts.push(`The price is near the lowest seen (${$(insight.min)}).`);
  }
  return parts.join(' ');
}

export async function advise(context) {
  const text = (await callBackend({ kind: 'advice', context })) ?? fallbackAdvice(context);
  return { verdict: context.evaluation.verdict, headline: HEADLINES[context.evaluation.verdict], text };
}

function fallbackChat(question, { summary: s }) {
  if (!s.isSet) return 'Set a budget in the Budget tab first, then ask me again.';
  const q = question.toLowerCase();
  const cat = s.categories.find((c) => q.includes(c.name.toLowerCase()));
  if (cat) {
    const left = cat.remaining === null ? 'no limit set' : `${$(cat.remaining)} ${cat.remaining < 0 ? 'over' : 'left'}`;
    return `You have spent ${$(cat.spent)} on ${cat.name} ${s.period} (${left}).`;
  }
  const afford = q.match(/\$?\s*(\d+(?:\.\d+)?)/);
  if (/afford|can i (buy|spend)/.test(q) && afford) {
    const amt = Number(afford[1]);
    return amt <= s.remaining
      ? `Yes — ${$(amt)} fits, leaving ${$(s.remaining - amt)} for the next ${s.daysLeft} days.`
      : `Not within your budget ${s.period} — you would be ${$(amt - s.remaining)} over.`;
  }
  return `You have spent ${$(s.spent)} of ${$(s.total)} ${s.period}, with ${$(s.remaining)} ${
    s.remaining < 0 ? 'over' : 'left'
  } and ${s.daysLeft} days to go.`;
}

export async function chat(question, context) {
  return (await callBackend({ kind: 'chat', question, context })) ?? fallbackChat(question, context);
}
