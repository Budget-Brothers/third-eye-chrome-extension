// Connection to the Finance Bro backend (FastAPI, hosted on Render).
// Endpoint reference: https://finance-bro-backend-hz84.onrender.com/docs
//
// Call this only from the service worker or extension pages (popup, options).
// Content scripts should message the service worker instead.
//
// Nothing in the extension uses these calls for features yet — this file only
// establishes the connection: base URL, one-time registration, auth, errors.

export const API_BASE_URL = 'https://finance-bro-backend-hz84.onrender.com';

const CREDENTIALS_KEY = 'backend'; // chrome.storage.local -> { userId, apiToken }
// Render's free plan sleeps after 15 idle minutes and takes ~50s to wake.
// Chrome stops a service worker whose fetch gets no response for 30s, so each
// attempt is kept short and the server is woken with repeated health checks.
const ATTEMPT_TIMEOUT_MS = 25000;
const WAKE_ATTEMPTS = 5;

export class ApiError extends Error {
  constructor(status, detail) {
    super(typeof detail === 'string' ? detail : JSON.stringify(detail));
    this.name = 'ApiError';
    this.status = status; // 0 = network failure or timeout
    this.detail = detail;
  }
}

async function send(path, { method = 'GET', body, token, timeoutMs = ATTEMPT_TIMEOUT_MS } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new ApiError(0, `Backend unreachable: ${err?.message ?? err}`);
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.detail ?? res.statusText);
  return data;
}

/** GET /healthz, retried until the server is awake. Resolves to { ok, llm_provider }. */
export async function wake() {
  let lastError;
  for (let i = 0; i < WAKE_ATTEMPTS; i++) {
    try {
      return await send('/healthz');
    } catch (err) {
      lastError = err;
      if (err.status !== 0) throw err; // server answered; retrying will not help
      await chrome.runtime.getPlatformInfo(); // extension API call keeps the worker alive
    }
  }
  throw lastError;
}

async function readCredentials() {
  return (await chrome.storage.local.get(CREDENTIALS_KEY))[CREDENTIALS_KEY] ?? null;
}

let registering = null;

/**
 * Returns { userId, apiToken }, registering with POST /v1/users the first time.
 * The token identifies this install; the backend cannot reissue it if lost.
 */
export function ensureUser() {
  registering ??= (async () => {
    const existing = await readCredentials();
    if (existing?.apiToken) return existing;
    await wake(); // so the one-time POST is not sent into a cold start
    const created = await send('/v1/users', { method: 'POST' });
    const credentials = { userId: created.user_id, apiToken: created.api_token };
    await chrome.storage.local.set({ [CREDENTIALS_KEY]: credentials });
    return credentials;
  })().finally(() => { registering = null; });
  return registering;
}

/**
 * Authenticated request. `path` includes the version prefix, e.g. '/v1/settings'.
 * Returns parsed JSON (null for 204) or throws ApiError.
 */
export async function request(path, { method = 'GET', body, timeoutMs } = {}) {
  const { apiToken } = await ensureUser();
  try {
    return await send(path, { method, body, token: apiToken, timeoutMs });
  } catch (err) {
    if (err.status !== 0) throw err;
    await wake(); // probably asleep: wake it, then try once more
    return send(path, { method, body, token: apiToken, timeoutMs });
  }
}

/** Round-trip check: server health plus an authenticated call. Never throws. */
export async function connectionStatus() {
  try {
    const health = await wake();
    const { userId } = await ensureUser();
    await request('/v1/settings');
    return { connected: true, baseUrl: API_BASE_URL, userId, llmProvider: health.llm_provider };
  } catch (err) {
    return { connected: false, baseUrl: API_BASE_URL, status: err.status ?? 0, error: err.message };
  }
}
