const crypto = require('crypto');
const { readDb, writeDb, genId } = require('./db');

async function deliverWebhook(hook, event, payload) {
  const body = JSON.stringify({
    event,
    app: 'TuyiTek Business Pack',
    timestamp: new Date().toISOString(),
    data: payload
  });

  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'TuyiTek-Business-Pack/1.0',
    'X-TuyiTek-Event': event
  };

  if (hook.secret) {
    const sig = crypto
      .createHmac('sha256', hook.secret)
      .update(body)
      .digest('hex');
    headers['X-TuyiTek-Signature'] = `sha256=${sig}`;
  }

  let statusCode = 0;
  let ok = false;
  let responseText = '';
  const started = Date.now();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(hook.url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal
    });
    clearTimeout(timer);
    statusCode = res.status;
    ok = res.ok;
    const text = await res.text();
    responseText = text.slice(0, 300);
  } catch (err) {
    statusCode = 0;
    ok = false;
    responseText = err.message || 'Network error';
  }

  const logEntry = {
    id: genId('log'),
    webhookId: hook.id,
    webhookName: hook.name,
    url: hook.url,
    event,
    ok,
    statusCode,
    durationMs: Date.now() - started,
    responsePreview: responseText,
    timestamp: new Date().toISOString()
  };

  const db = readDb();
  db.webhookLogs = [logEntry, ...(db.webhookLogs || [])].slice(0, 50);
  writeDb(db);

  return logEntry;
}

async function emitEvent(event, payload) {
  const db = readDb();
  const targets = (db.webhooks || []).filter(
    (w) => w.enabled && w.url && w.url.trim() && (w.events || []).includes(event)
  );
  if (targets.length === 0) return [];
  const results = await Promise.all(
    targets.map((hook) => deliverWebhook(hook, event, payload))
  );
  return results;
}

module.exports = {
  deliverWebhook,
  emitEvent
};
