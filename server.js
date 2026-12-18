const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { readDb, writeDb, genId, formatNgPhone, todayStr } = require('./backend/db');
const { computeSummary } = require('./backend/summary');
const { deliverWebhook, emitEvent } = require('./backend/webhooks');
const { runBackup, buildSheetCsv, listBackups, startNightlyScheduler } = require('./backend/backup');
const { getSessionUser, createAccount, loginAccount, logoutSession } = require('./backend/auth');

const PORT = process.env.PORT || 3050;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(payload);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const safePath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath === '/' ? 'index.html' : safePath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  });
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    return res.end();
  }

  try {
    // Auth (Account Creation & Sign In)
    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = getSessionUser(req);
      return sendJson(res, 200, { user });
    }

    if (pathname === '/api/auth/signup' && method === 'POST') {
      const body = await parseBody(req);
      const result = createAccount(body);
      if (result.error) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 201, result);
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await parseBody(req);
      const result = loginAccount(body);
      if (result.error) return sendJson(res, 401, { error: result.error });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      logoutSession(req);
      return sendJson(res, 200, { ok: true });
    }

    // Backups (Nightly Google Sheet + Local Snapshots)
    if (pathname === '/api/backup/status' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, {
        config: (db.settings && db.settings.backup) || { enabled: false, sheetWebhookUrl: '', time: '23:00', lastRun: null },
        snapshots: listBackups()
      });
    }

    if (pathname === '/api/backup/run' && method === 'POST') {
      const record = await runBackup('manual');
      return sendJson(res, 200, { ok: true, backup: record, snapshots: listBackups() });
    }

    if (pathname === '/api/backup/csv' && method === 'GET') {
      const sheet = urlObj.searchParams.get('sheet') || 'all';
      const db = readDb();
      const csv = buildSheetCsv(db, sheet);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="tuyitek-backup-${sheet}-${todayStr()}.csv"`,
        'Access-Control-Allow-Origin': '*'
      });
      return res.end(csv);
    }

    // Health
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, app: 'TuyiTek Business Pack', time: new Date().toISOString() });
    }

    // Bootstrap
    if (pathname === '/api/bootstrap' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, {
        settings: db.settings,
        transactions: db.transactions || [],
        jobs: db.jobs || [],
        debts: db.debts || [],
        inventory: db.inventory || [],
        invoices: db.invoices || [],
        webhooks: db.webhooks || [],
        webhookLogs: db.webhookLogs || [],
        summaries: {
          daily: computeSummary(db, 'daily'),
          weekly: computeSummary(db, 'weekly')
        }
      });
    }

    // Settings
    if (pathname === '/api/settings' && method === 'PUT') {
      const body = await parseBody(req);
      const db = readDb();
      db.settings = { ...db.settings, ...body };
      writeDb(db);
      return sendJson(res, 200, db.settings);
    }

    // Summary
    if (pathname === '/api/summary' && method === 'GET') {
      const period = urlObj.searchParams.get('period') === 'weekly' ? 'weekly' : 'daily';
      const db = readDb();
      return sendJson(res, 200, computeSummary(db, period));
    }

    if (pathname === '/api/summary/dispatch' && method === 'POST') {
      const body = await parseBody(req);
      const period = body.period === 'weekly' ? 'weekly' : 'daily';
      const db = readDb();
      const summary = computeSummary(db, period);
      const eventName = period === 'weekly' ? 'summary.weekly' : 'summary.daily';
      const results = await emitEvent(eventName, summary);
      return sendJson(res, 200, {
        event: eventName,
        summary,
        dispatchedCount: results.length,
        results
      });
    }

    // Transactions (Voice Ledger)
    if (pathname === '/api/transactions' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.transactions || []);
    }

    if (pathname === '/api/transactions' && method === 'POST') {
      const body = await parseBody(req);
      const amount = Number(body.amount);
      if (!amount || amount <= 0) {
        return sendJson(res, 400, { error: 'Amount must be greater than zero' });
      }
      const tx = {
        id: genId('tx'),
        type: body.type === 'expense' ? 'expense' : 'income',
        amount,
        category: String(body.category || (body.type === 'expense' ? 'Expense' : 'Sales')).trim(),
        description: String(body.description || 'Ledger entry').trim(),
        date: body.date || todayStr(),
        source: body.source || 'manual',
        createdAt: new Date().toISOString()
      };
      const db = readDb();
      db.transactions = [tx, ...(db.transactions || [])];
      writeDb(db);
      emitEvent('ledger.created', tx).catch(() => {});
      return sendJson(res, 201, tx);
    }

    if (pathname.startsWith('/api/transactions/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const db = readDb();
      db.transactions = (db.transactions || []).filter((t) => t.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true, id });
    }

    // Jobs (Job Booking)
    if (pathname === '/api/jobs' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.jobs || []);
    }

    if (pathname === '/api/jobs' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.customerName || !body.customerPhone || !body.item || !body.collectionDate) {
        return sendJson(res, 400, { error: 'Customer name, phone, item, and collection date are required' });
      }
      const db = readDb();
      const job = {
        id: genId('job'),
        customerName: String(body.customerName).trim(),
        customerPhone: formatNgPhone(body.customerPhone),
        workerPhone: formatNgPhone(body.workerPhone || db.settings.workerPhone || ''),
        item: String(body.item).trim(),
        details: String(body.details || '').trim(),
        collectionDate: body.collectionDate,
        notifyEmail: String(body.notifyEmail || db.settings.ownerEmail || '').trim(),
        businessName: String(body.businessName || db.settings.businessName || '').trim(),
        price: Number(body.price || 0),
        paidToLedger: false,
        status: body.status || 'pending',
        createdAt: new Date().toISOString()
      };
      db.jobs = [job, ...(db.jobs || [])];
      writeDb(db);
      emitEvent('job.created', job).catch(() => {});
      return sendJson(res, 201, job);
    }

    const jobPayMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/pay$/);
    if (jobPayMatch && method === 'POST') {
      const id = jobPayMatch[1];
      const db = readDb();
      const job = (db.jobs || []).find((j) => j.id === id);
      if (!job) return sendJson(res, 404, { error: 'Job not found' });
      if (job.paidToLedger) return sendJson(res, 400, { error: 'Payment already recorded in ledger' });
      const amount = Number(job.price || 0);
      if (amount <= 0) return sendJson(res, 400, { error: 'Set a job price before recording payment' });

      job.paidToLedger = true;
      const tx = {
        id: genId('tx'),
        type: 'income',
        amount,
        category: 'Service',
        description: `Job payment: ${job.item} (${job.customerName})`,
        date: todayStr(),
        source: 'job',
        jobId: job.id,
        createdAt: new Date().toISOString()
      };
      db.transactions = [tx, ...(db.transactions || [])];
      writeDb(db);
      emitEvent('ledger.created', tx).catch(() => {});
      emitEvent('job.paid', { job, transaction: tx }).catch(() => {});
      return sendJson(res, 200, { job, transaction: tx });
    }

    if (pathname.startsWith('/api/jobs/') && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = await parseBody(req);
      const db = readDb();
      const job = (db.jobs || []).find((j) => j.id === id);
      if (!job) return sendJson(res, 404, { error: 'Job not found' });
      const prevStatus = job.status;
      Object.assign(job, body);
      if (body.customerPhone) job.customerPhone = formatNgPhone(body.customerPhone);
      if (body.workerPhone) job.workerPhone = formatNgPhone(body.workerPhone);
      writeDb(db);
      if (body.status && body.status !== prevStatus) {
        emitEvent('job.status_changed', { job, previousStatus: prevStatus }).catch(() => {});
      }
      return sendJson(res, 200, job);
    }

    if (pathname.startsWith('/api/jobs/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const db = readDb();
      db.jobs = (db.jobs || []).filter((j) => j.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true, id });
    }

    // Debts
    if (pathname === '/api/debts' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.debts || []);
    }

    if (pathname === '/api/debts' && method === 'POST') {
      const body = await parseBody(req);
      const amount = Number(body.amount);
      if (!body.person || !amount || amount <= 0) {
        return sendJson(res, 400, { error: 'Person and positive amount are required' });
      }
      const debt = {
        id: genId('debt'),
        type: body.type === 'payable' ? 'payable' : 'receivable',
        person: String(body.person).trim(),
        phone: formatNgPhone(body.phone || ''),
        amount,
        note: String(body.note || '').trim(),
        dueDate: body.dueDate || '',
        status: 'open',
        createdAt: new Date().toISOString()
      };
      const db = readDb();
      db.debts = [debt, ...(db.debts || [])];
      writeDb(db);
      emitEvent('debt.created', debt).catch(() => {});
      return sendJson(res, 201, debt);
    }

    if (pathname.startsWith('/api/debts/') && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = await parseBody(req);
      const db = readDb();
      const debt = (db.debts || []).find((d) => d.id === id);
      if (!debt) return sendJson(res, 404, { error: 'Debt not found' });
      Object.assign(debt, body);
      writeDb(db);
      return sendJson(res, 200, debt);
    }

    if (pathname.startsWith('/api/debts/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const db = readDb();
      db.debts = (db.debts || []).filter((d) => d.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true, id });
    }

    // Inventory
    if (pathname === '/api/inventory' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.inventory || []);
    }

    if (pathname === '/api/inventory' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.name) return sendJson(res, 400, { error: 'Item name is required' });
      const item = {
        id: genId('inv'),
        name: String(body.name).trim(),
        sku: String(body.sku || '').trim(),
        quantity: Number(body.quantity || 0),
        lowStockAt: Number(body.lowStockAt || 5),
        costPrice: Number(body.costPrice || 0),
        sellPrice: Number(body.sellPrice || 0),
        createdAt: new Date().toISOString()
      };
      const db = readDb();
      db.inventory = [item, ...(db.inventory || [])];
      writeDb(db);
      return sendJson(res, 201, item);
    }

    if (pathname.startsWith('/api/inventory/') && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = await parseBody(req);
      const db = readDb();
      const item = (db.inventory || []).find((i) => i.id === id);
      if (!item) return sendJson(res, 404, { error: 'Item not found' });
      Object.assign(item, body);
      writeDb(db);
      return sendJson(res, 200, item);
    }

    if (pathname.startsWith('/api/inventory/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const db = readDb();
      db.inventory = (db.inventory || []).filter((i) => i.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true, id });
    }

    // Invoices
    if (pathname === '/api/invoices' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.invoices || []);
    }

    if (pathname === '/api/invoices' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.customerName || !Array.isArray(body.items) || !body.items.length) {
        return sendJson(res, 400, { error: 'Customer name and at least one item are required' });
      }
      const subtotal = body.items.reduce((s, it) => s + Number(it.qty || 1) * Number(it.price || 0), 0);
      const discount = Number(body.discount || 0);
      const vatRate = Number(body.vatRate != null ? body.vatRate : 7.5);
      const taxable = Math.max(0, subtotal - discount);
      const vat = Math.round((taxable * vatRate) / 100);
      const total = taxable + vat;
      const invoice = {
        id: genId('invdoc'),
        invoiceNo: `INV-${Date.now().toString().slice(-6)}`,
        customerName: String(body.customerName).trim(),
        customerPhone: formatNgPhone(body.customerPhone || ''),
        items: body.items,
        subtotal,
        discount,
        vatRate,
        vat,
        total,
        dueDate: body.dueDate || todayStr(),
        notes: String(body.notes || '').trim(),
        paidToLedger: false,
        createdAt: new Date().toISOString()
      };
      const db = readDb();
      db.invoices = [invoice, ...(db.invoices || [])];
      writeDb(db);
      return sendJson(res, 201, invoice);
    }

    const invPayMatch = pathname.match(/^\/api\/invoices\/([^/]+)\/pay$/);
    if (invPayMatch && method === 'POST') {
      const id = invPayMatch[1];
      const db = readDb();
      const inv = (db.invoices || []).find((i) => i.id === id);
      if (!inv) return sendJson(res, 404, { error: 'Invoice not found' });
      if (inv.paidToLedger) return sendJson(res, 400, { error: 'Already recorded in ledger' });
      inv.paidToLedger = true;
      const tx = {
        id: genId('tx'),
        type: 'income',
        amount: Number(inv.total || 0),
        category: 'Invoice',
        description: `Invoice ${inv.invoiceNo}: ${inv.customerName}`,
        date: todayStr(),
        source: 'invoice',
        createdAt: new Date().toISOString()
      };
      db.transactions = [tx, ...(db.transactions || [])];
      writeDb(db);
      emitEvent('ledger.created', tx).catch(() => {});
      return sendJson(res, 200, { invoice: inv, transaction: tx });
    }

    if (pathname.startsWith('/api/invoices/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const db = readDb();
      db.invoices = (db.invoices || []).filter((i) => i.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true, id });
    }

    // Webhooks
    if (pathname === '/api/webhooks/logs' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.webhookLogs || []);
    }

    if (pathname === '/api/webhooks/logs' && method === 'DELETE') {
      const db = readDb();
      db.webhookLogs = [];
      writeDb(db);
      return sendJson(res, 200, { cleared: true });
    }

    if (pathname === '/api/webhooks' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.webhooks || []);
    }

    if (pathname === '/api/webhooks' && method === 'POST') {
      const body = await parseBody(req);
      const hook = {
        id: genId('wh'),
        name: String(body.name || 'Webhook Endpoint').trim(),
        url: String(body.url || '').trim(),
        secret: String(body.secret || '').trim(),
        events: Array.isArray(body.events) && body.events.length > 0
          ? body.events
          : ['job.created', 'ledger.created', 'summary.daily', 'summary.weekly'],
        enabled: Boolean(body.enabled && body.url),
        createdAt: new Date().toISOString()
      };
      const db = readDb();
      db.webhooks = [hook, ...(db.webhooks || [])];
      writeDb(db);
      return sendJson(res, 201, hook);
    }

    const whTestMatch = pathname.match(/^\/api\/webhooks\/([^/]+)\/test$/);
    if (whTestMatch && method === 'POST') {
      const id = whTestMatch[1];
      const db = readDb();
      const hook = (db.webhooks || []).find((w) => w.id === id);
      if (!hook) return sendJson(res, 404, { error: 'Webhook not found' });
      if (!hook.url) return sendJson(res, 400, { error: 'Please save a webhook URL first' });
      const log = await deliverWebhook(hook, 'webhook.test', {
        message: 'Test ping from TuyiTek Business Pack',
        businessName: db.settings.businessName
      });
      return sendJson(res, 200, log);
    }

    if (pathname.startsWith('/api/webhooks/') && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = await parseBody(req);
      const db = readDb();
      const hook = (db.webhooks || []).find((w) => w.id === id);
      if (!hook) return sendJson(res, 404, { error: 'Webhook not found' });
      Object.assign(hook, body);
      writeDb(db);
      return sendJson(res, 200, hook);
    }

    if (pathname.startsWith('/api/webhooks/') && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const db = readDb();
      db.webhooks = (db.webhooks || []).filter((w) => w.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true, id });
    }

    return sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Server error' });
  }
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    return handleApi(req, res, urlObj);
  }
  serveStatic(urlObj.pathname, res);
});

server.listen(PORT, () => {
  startNightlyScheduler();
  console.log(`TuyiTek Business Pack running at http://localhost:${PORT}`);
});
