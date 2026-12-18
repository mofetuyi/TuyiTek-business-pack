const fs = require('fs');
const path = require('path');
const { readDb, writeDb, todayStr } = require('./db');
const { emitEvent } = require('./webhooks');
const { computeSummary } = require('./summary');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
let lastAutoBackupDate = null;

function ensureBackupDir() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function buildBackupPayload(db) {
  return {
    app: 'TuyiTek Business Pack',
    date: todayStr(),
    timestamp: new Date().toISOString(),
    businessName: (db.settings && db.settings.businessName) || 'TuyiTek Workshop & Store',
    summaryDaily: computeSummary(db, 'daily'),
    summaryWeekly: computeSummary(db, 'weekly'),
    sheets: {
      transactions: db.transactions || [],
      jobs: db.jobs || [],
      debts: db.debts || []
    }
  };
}

function toCsvRows(items, columns) {
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = columns.map(esc).join(',');
  const rows = (items || []).map((item) => columns.map((c) => esc(item[c])).join(','));
  return [header, ...rows].join('\n');
}

function buildSheetCsv(db, sheet = 'all') {
  const sections = [];
  if (sheet === 'all' || sheet === 'transactions') {
    sections.push('# TRANSACTIONS');
    sections.push(toCsvRows(db.transactions, ['id', 'date', 'type', 'category', 'amount', 'description', 'source']));
  }
  if (sheet === 'all' || sheet === 'jobs') {
    sections.push('# JOBS');
    sections.push(toCsvRows(db.jobs, ['id', 'customerName', 'customerPhone', 'workerPhone', 'item', 'details', 'collectionDate', 'price', 'paidToLedger', 'status']));
  }
  if (sheet === 'all' || sheet === 'debts') {
    sections.push('# DEBTS');
    sections.push(toCsvRows(db.debts, ['id', 'type', 'person', 'phone', 'amount', 'note', 'dueDate', 'status']));
  }
  return sections.join('\n\n');
}

async function runBackup(trigger = 'manual') {
  ensureBackupDir();
  const db = readDb();
  const backupCfg = (db.settings && db.settings.backup) || {};
  const payload = buildBackupPayload(db);

  // 1. Always save local JSON snapshot
  const filename = `backup-${todayStr()}-${Date.now()}.json`;
  const filePath = path.join(BACKUP_DIR, filename);
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');

  // 2. Push to configured Google Sheet Apps Script / Webhook URL if set
  let sheetStatus = 'skipped';
  let sheetDetail = 'No Google Sheet Webhook URL configured';
  if (backupCfg.sheetWebhookUrl && backupCfg.sheetWebhookUrl.trim()) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(backupCfg.sheetWebhookUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger, ...payload }),
        signal: controller.signal
      });
      clearTimeout(timer);
      sheetStatus = res.ok ? 'ok' : `http_${res.status}`;
      sheetDetail = (await res.text()).slice(0, 200) || `HTTP ${res.status}`;
    } catch (err) {
      sheetStatus = 'error';
      sheetDetail = err.message || 'Network error';
    }
  }

  // 3. Emit webhook event for any subscribed automation
  await emitEvent('backup.nightly', { trigger, filename, sheetStatus, counts: {
    transactions: payload.sheets.transactions.length,
    jobs: payload.sheets.jobs.length,
    debts: payload.sheets.debts.length
  }}).catch(() => {});

  const record = {
    trigger,
    timestamp: new Date().toISOString(),
    filename,
    sheetStatus,
    sheetDetail
  };

  db.settings = db.settings || {};
  db.settings.backup = {
    enabled: Boolean(backupCfg.enabled),
    sheetWebhookUrl: backupCfg.sheetWebhookUrl || '',
    time: backupCfg.time || '23:00',
    lastRun: record
  };
  writeDb(db);

  return record;
}

function listBackups() {
  ensureBackupDir();
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .slice(0, 15);
}

function startNightlyScheduler() {
  setInterval(() => {
    try {
      const db = readDb();
      const cfg = db.settings && db.settings.backup;
      if (!cfg || !cfg.enabled) return;

      const now = new Date();
      const today = todayStr();
      const [hh, mm] = String(cfg.time || '23:00').split(':').map((n) => parseInt(n, 10));
      if (now.getHours() === hh && now.getMinutes() === mm && lastAutoBackupDate !== today) {
        lastAutoBackupDate = today;
        runBackup('nightly_auto').catch((err) => console.error('Nightly backup failed:', err.message));
      }
    } catch (err) {
      // ignore transient errors
    }
  }, 30 * 1000);
}

module.exports = {
  runBackup,
  buildSheetCsv,
  listBackups,
  startNightlyScheduler
};
