// ai.js — optional AI understanding through the BolBill AI service (/api/parse).
// The local parser always runs first; this only refines the bill when the
// service is running with an API key. Any failure → null → keep the local parse.

let status = 'unknown'; // 'on' | 'key_not_set' | 'sdk_missing' | 'off'

/** Ask the service once whether AI is available. */
export async function checkAI() {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    status = r.ok ? ((await r.json()).ai || 'off') : 'off';
  } catch {
    status = 'off';
  }
  return status;
}

export const aiStatus = () => status;

const num = (v, { zero = false, max = 1e9 } = {}) => {
  const n = Number(v);
  return v != null && Number.isFinite(n) && (zero ? n >= 0 : n > 0) && n <= max ? n : null;
};

/** Validate the service's answer into the app's order shape. */
function toOrder(o, text) {
  if (!o || typeof o !== 'object') return null;
  const items = (Array.isArray(o.items) ? o.items : []).map((it) => ({
    name: String(it.name || '').trim(),
    qty: num(it.qty, { max: 1e6 }),
    rate: num(it.rate, { max: 1e8 }),
    unit: String(it.unit || 'pcs'),
  })).filter((it) => it.name || it.qty != null || it.rate != null);
  return {
    customer: String(o.customer || '').trim(),
    customerState: o.customerState || null,
    inter: !!o.inter,
    gstRate: num(o.gstRate, { zero: true, max: 40 }),
    items,
    transcript: text,
  };
}

/** Extract bill fields with AI; resolves to an order or null (off, slow, error). */
export async function aiParse(text, lang, homeState, timeoutMs = 8000) {
  if (status !== 'on') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch('/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang, homeState }),
      signal: ctrl.signal,
    });
    if (!r.ok) {
      if (r.status === 503) status = 'key_not_set';
      return null;
    }
    return toOrder((await r.json()).order, text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
