const crypto = require('crypto');
const { readDb, writeDb, genId } = require('./db');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, key] = stored.split(':');
  const hash = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (hash.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(hash, keyBuf);
}

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'osanyintuyimofeoluwa@gmail.com').trim().toLowerCase();

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    businessName: u.businessName,
    isAdmin: String(u.email || '').trim().toLowerCase() === ADMIN_EMAIL,
    createdAt: u.createdAt
  };
}

function getToken(req) {
  const header = req.headers['authorization'] || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return '';
}

function getSessionUser(req) {
  const token = getToken(req);
  if (!token) return null;
  const db = readDb();
  const userId = (db.sessions || {})[token];
  if (!userId) return null;
  const user = (db.users || []).find((u) => u.id === userId);
  return publicUser(user);
}

function createAccount({ name, email, password, businessName }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!cleanName || !cleanEmail || !password || String(password).length < 6) {
    return { error: 'Name, email, and a password of at least 6 characters are required.' };
  }
  const db = readDb();
  db.users = db.users || [];
  db.sessions = db.sessions || {};
  if (db.users.some((u) => u.email === cleanEmail)) {
    return { error: 'An account with this email already exists.' };
  }
  const user = {
    id: genId('usr'),
    name: cleanName,
    email: cleanEmail,
    businessName: String(businessName || 'TuyiTek Business Pack').trim(),
    passwordHash: hashPassword(String(password)),
    createdAt: new Date().toISOString()
  };
  db.users.push(user);
  if (!db.settings) db.settings = {};
  if (businessName) db.settings.businessName = user.businessName;
  if (!db.settings.ownerEmail) db.settings.ownerEmail = cleanEmail;

  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[token] = user.id;
  writeDb(db);
  return { token, user: publicUser(user) };
}

function loginAccount({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const db = readDb();
  db.users = db.users || [];
  db.sessions = db.sessions || {};
  const user = db.users.find((u) => u.email === cleanEmail);
  if (!user || !verifyPassword(String(password || ''), user.passwordHash)) {
    return { error: 'Invalid email or password.' };
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[token] = user.id;
  writeDb(db);
  return { token, user: publicUser(user) };
}

function logoutSession(req) {
  const token = getToken(req);
  if (!token) return;
  const db = readDb();
  if (db.sessions && db.sessions[token]) {
    delete db.sessions[token];
    writeDb(db);
  }
}

module.exports = {
  getSessionUser,
  createAccount,
  loginAccount,
  logoutSession
};
