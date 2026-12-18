const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'store.json');

function genId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function formatNgPhone(raw) {
  if (!raw) return '';
  const cleaned = String(raw).replace(/[^\d+]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('234')) return `+${cleaned}`;
  if (cleaned.startsWith('0')) return `+234${cleaned.slice(1)}`;
  return `+234${cleaned}`;
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysStr(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function getDefaultData() {
  const today = todayStr();
  return {
    settings: {
      businessName: 'TuyiTek Workshop & Store',
      currency: 'NGN',
      currencySymbol: '₦',
      ownerEmail: '',
      workerPhone: '+2348030000000'
    },
    transactions: [
      {
        id: genId('tx'),
        type: 'income',
        amount: 45000,
        category: 'Service',
        description: 'Ankara gown tailoring deposit',
        date: today,
        source: 'job',
        createdAt: new Date().toISOString()
      },
      {
        id: genId('tx'),
        type: 'income',
        amount: 28000,
        category: 'Sales',
        description: 'Walk-in fabric & accessories sale',
        date: today,
        source: 'voice',
        createdAt: new Date().toISOString()
      },
      {
        id: genId('tx'),
        type: 'expense',
        amount: 12000,
        category: 'Materials',
        description: 'Thread, zippers & lining purchase',
        date: today,
        source: 'manual',
        createdAt: new Date().toISOString()
      },
      {
        id: genId('tx'),
        type: 'income',
        amount: 65000,
        category: 'Service',
        description: 'Dining table varnish & repair',
        date: addDaysStr(-2),
        source: 'job',
        createdAt: new Date(Date.now() - 2 * 86400000).toISOString()
      },
      {
        id: genId('tx'),
        type: 'expense',
        amount: 18500,
        category: 'Fuel / Power',
        description: 'Generator fuel for workshop',
        date: addDaysStr(-3),
        source: 'manual',
        createdAt: new Date(Date.now() - 3 * 86400000).toISOString()
      }
    ],
    jobs: [
      {
        id: genId('job'),
        customerName: 'Amina Bello',
        customerPhone: '+2348031234567',
        workerPhone: '+2348030000000',
        item: 'Ankara 3-piece outfit',
        details: 'Slim fit, gold trim on cuffs',
        collectionDate: addDaysStr(2),
        notifyEmail: 'amina@example.com',
        businessName: 'TuyiTek Workshop & Store',
        price: 45000,
        paidToLedger: true,
        status: 'in_progress',
        createdAt: new Date().toISOString()
      },
      {
        id: genId('job'),
        customerName: 'Chidi Okafor',
        customerPhone: '+2348098765432',
        workerPhone: '+2348030000000',
        item: 'Toyota Camry brake pad service',
        details: 'Front & rear pads replacement + check rotors',
        collectionDate: addDaysStr(1),
        notifyEmail: 'chidi@example.com',
        businessName: 'TuyiTek Workshop & Store',
        price: 38000,
        paidToLedger: false,
        status: 'ready',
        createdAt: new Date().toISOString()
      },
      {
        id: genId('job'),
        customerName: 'Tunde Adeyemi',
        customerPhone: '+2348055551212',
        workerPhone: '+2348030000000',
        item: 'Wooden dining chair repair',
        details: 'Re-glue two legs and polish',
        collectionDate: addDaysStr(5),
        notifyEmail: '',
        businessName: 'TuyiTek Workshop & Store',
        price: 22000,
        paidToLedger: false,
        status: 'pending',
        createdAt: new Date().toISOString()
      }
    ],
    debts: [
      {
        id: genId('debt'),
        type: 'receivable',
        person: 'Kemi Yusuf',
        phone: '+2348022223344',
        amount: 15000,
        note: 'Balance for custom blouse',
        dueDate: addDaysStr(3),
        status: 'open',
        createdAt: new Date().toISOString()
      }
    ],
    webhooks: [
      {
        id: genId('wh'),
        name: 'Automation Endpoint (Zapier / n8n / Make)',
        url: '',
        secret: '',
        events: ['job.created', 'ledger.created', 'summary.daily', 'summary.weekly'],
        enabled: false,
        createdAt: new Date().toISOString()
      }
    ],
    webhookLogs: []
  };
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify(getDefaultData(), null, 2), 'utf8');
  }
}

function readDb() {
  ensureDb();
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  return JSON.parse(raw);
}

function writeDb(data) {
  ensureDb();
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = {
  readDb,
  writeDb,
  genId,
  formatNgPhone,
  todayStr
};
