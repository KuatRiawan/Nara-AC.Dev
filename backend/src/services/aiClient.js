const config = require('../config');
const { E } = require('../errors');

async function call(path, { method = 'POST', body, timeoutMs = config.aiTimeoutMs } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    const headers = { 'content-type': 'application/json' };
    if (config.aiApiKey) {
      headers['X-AI-API-Key'] = config.aiApiKey;
    }
    res = await fetch(`${config.aiServiceUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    const timedOut = e && e.name === 'AbortError';
    const err = E.unavailable(
      timedOut ? 'Layanan AI terlalu lama merespons.' : 'Layanan AI sedang tidak dapat dihubungi.',
      { reason: timedOut ? 'timeout' : 'unreachable' },
    );
    throw err;
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* body bukan JSON */ }
  if (!res.ok) {
    const err = new Error(`AI service HTTP ${res.status}`);
    err.aiStatus = res.status;
    err.aiBody = data;
    if (res.status >= 500) throw E.unavailable('Layanan AI mengalami gangguan.', { reason: `http_${res.status}` });
    throw err;
  }
  if (data === null) {
    throw E.unavailable('Respons layanan AI tidak valid.', { reason: 'invalid_response' });
  }
  return data;
}

const predictIntent = (text) => call('/predict-intent', { body: { text } });

const chat = (message, sessionId = 'default-session', options = {}) => {
  const body = {
    message,
    session_id: String(sessionId || 'default-session'),
  };
  if (options.orderContext !== undefined) body.order_context = options.orderContext;
  if (options.resetSession !== undefined) body.reset_session = Boolean(options.resetSession);
  return call('/chat', { body, timeoutMs: 25000 });
};

const resetSession = (sessionId) =>
  call('/chat/reset', { body: { session_id: String(sessionId || 'default-session') }, timeoutMs: 5000 });

const estimate = (payload) => call('/estimate', { body: payload, timeoutMs: 10000 });

const segment = (payload) => call('/segment', { body: payload, timeoutMs: 10000 });

const predictCost = (data) => call('/predict-cost', { body: data });

const predictMaintenance = (data) => call('/predict-maintenance', { body: data });

const health = () => call('/health', { method: 'GET', timeoutMs: 2500 });

module.exports = {
  predictIntent,
  chat,
  resetSession,
  estimate,
  segment,
  predictCost,
  predictMaintenance,
  health,
};
