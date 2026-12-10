'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { cert, getApps, initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

const app = express();
const port = Number(process.env.PORT) || 3000;
const sessionSecret = process.env.SESSION_SECRET;
const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be set to a random value of at least 32 characters.');
}
if (!serviceAccountJson) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT must be set to the Firebase service-account JSON.');
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(serviceAccountJson);
} catch (error) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT must contain valid JSON.', { cause: error });
}

const firebaseApp = getApps()[0] || initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore(firebaseApp);
const users = db.collection('users');
const shops = db.collection('shops');
const loginCodes = db.collection('loginCodes');
const ledgerChunks = db.collection('ledgerChunks');
const system = db.collection('system');
const LEDGER_CHUNK_CHARS = 180000;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

const loginAttempts = new Map();
const registrationAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
const IP_LOGIN_MAX_ATTEMPTS = 40;
const REGISTRATION_WINDOW_MS = 60 * 60 * 1000;
const REGISTRATION_MAX_ATTEMPTS = 5;
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function validPhone(phone) {
  const digits = normalizePhone(phone);
  return digits.length >= 9 && digits.length <= 15 ? digits : null;
}

function createLoginCode() {
  return String(10000 + crypto.randomInt(0, 90000));
}

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(password, salt, 64, (error, key) => {
      if (error) return reject(error);
      resolve(`${salt.toString('hex')}:${key.toString('hex')}`);
    });
  });
}

function verifyPassword(password, storedHash) {
  const [saltHex, keyHex] = String(storedHash || '').split(':');
  if (!saltHex || !keyHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(keyHex, 'hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, expected.length, (error, actual) => {
      if (error) return reject(error);
      resolve(actual.length === expected.length && crypto.timingSafeEqual(actual, expected));
    });
  });
}

function signSession(userId) {
  const payload = Buffer.from(JSON.stringify({
    userId,
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = crypto.createHmac('sha256', sessionSecret).update(payload).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return session.expiresAt > Math.floor(Date.now() / 1000) ? session : null;
  } catch {
    return null;
  }
}

function setSessionCookie(res, userId) {
  const token = signSession(userId);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `qd_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `qd_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || '').split(';');
  const item = cookies.find(cookie => cookie.trim().startsWith(`${name}=`));
  return item ? decodeURIComponent(item.trim().slice(name.length + 1)) : '';
}

async function requireUser(req, res, next) {
  const session = verifySession(cookieValue(req, 'qd_session'));
  if (!session) return res.status(401).json({ error: 'Tizimga qayta kiring.' });
  try {
    const snapshot = await users.doc(session.userId).get();
    const user = snapshot.exists ? snapshot.data() : null;
    if (!user || !user.active) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Hisob faol emas. Do‘kon egasiga murojaat qiling.' });
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

function requireOwner(req, res, next) {
  if (req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Bu amalni faqat do‘kon egasi bajarishi mumkin.' });
  }
  next();
}

function limitLoginAttempts(req, res, next) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const login = String(req.body?.login || '').trim();
  const key = `${ip}:${login}`;
  const now = Date.now();
  const attempts = (loginAttempts.get(key) || []).filter(time => now - time < LOGIN_WINDOW_MS);
  const ipAttempts = (loginAttempts.get(ip) || []).filter(time => now - time < LOGIN_WINDOW_MS);
  if (attempts.length >= LOGIN_MAX_ATTEMPTS || ipAttempts.length >= IP_LOGIN_MAX_ATTEMPTS) {
    return res.status(429).json({ error: 'Kirish urinishlari ko‘payib ketdi. 15 daqiqadan so‘ng urinib ko‘ring.' });
  }
  loginAttempts.set(key, attempts);
  req.loginAttemptKey = key;
  req.loginIpKey = ip;
  next();
}

function recordLoginFailure(req) {
  const now = Date.now();
  for (const key of [req.loginAttemptKey, req.loginIpKey]) {
    const attempts = (loginAttempts.get(key) || []).filter(time => now - time < LOGIN_WINDOW_MS);
    attempts.push(now);
    loginAttempts.set(key, attempts);
  }
  if (loginAttempts.size > 10000) {
    for (const [key, attempts] of loginAttempts) {
      if (!attempts.some(time => now - time < LOGIN_WINDOW_MS)) loginAttempts.delete(key);
    }
  }
}

function limitRegistrations(req, res, next) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const attempts = (registrationAttempts.get(ip) || []).filter(time => now - time < REGISTRATION_WINDOW_MS);
  if (attempts.length >= REGISTRATION_MAX_ATTEMPTS) {
    return res.status(429).json({ error: 'Ro‘yxatdan o‘tish urinishlari ko‘payib ketdi. Keyinroq urinib ko‘ring.' });
  }
  attempts.push(now);
  registrationAttempts.set(ip, attempts);
  next();
}

function validateData(data) {
  return Boolean(data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.customers));
}

function splitLedgerData(data) {
  const serialized = JSON.stringify(data);
  const chunks = [];
  for (let start = 0; start < serialized.length;) {
    let end = Math.min(start + LEDGER_CHUNK_CHARS, serialized.length);
    const lastCodeUnit = serialized.charCodeAt(end - 1);
    if (end < serialized.length && lastCodeUnit >= 0xD800 && lastCodeUnit <= 0xDBFF) {
      end--;
    }
    chunks.push(serialized.slice(start, end));
    start = end;
  }
  return chunks;
}

function writeLedgerChunks(transaction, shopId, chunks, version, previousChunkCount = 0) {
  for (let index = 0; index < chunks.length; index++) {
    transaction.set(ledgerChunks.doc(`${shopId}_${index}`), { version, payload: chunks[index] });
  }
  for (let index = chunks.length; index < previousChunkCount; index++) {
    transaction.delete(ledgerChunks.doc(`${shopId}_${index}`));
  }
}

async function readShopLedger(shopId) {
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(shops.doc(shopId));
    if (!snapshot.exists) return null;
    const shop = snapshot.data();
    if (!Number.isSafeInteger(shop.chunkCount) || shop.chunkCount < 1) {
      throw new Error(`Invalid ledger chunk count for shop ${shopId}.`);
    }
    const references = Array.from(
      { length: shop.chunkCount },
      (_, index) => ledgerChunks.doc(`${shopId}_${index}`)
    );
    const chunkSnapshots = await transaction.getAll(...references);
    if (chunkSnapshots.some(chunk => !chunk.exists || chunk.get('version') !== shop.version)) {
      throw new Error(`Ledger chunks are inconsistent for shop ${shopId}.`);
    }
    const serialized = chunkSnapshots.map(chunk => chunk.get('payload')).join('');
    return { data: JSON.parse(serialized), version: Number(shop.version) };
  });
}

async function checkFirestoreConnection() {
  await system.doc('health').get();
}

app.post('/api/setup', limitRegistrations, async (req, res, next) => {
  const { name, phone, shopName, data } = req.body || {};
  const phoneDigits = validPhone(phone);
  if (typeof name !== 'string' || !name.trim() || !phoneDigits ||
      typeof shopName !== 'string' || !shopName.trim() || !validateData(data)) {
    return res.status(400).json({ error: 'Do‘kon nomi, ism, to‘g‘ri telefon raqami va ma’lumotlar talab qilinadi.' });
  }

  try {
    const passwordHash = await hashPassword(phoneDigits);
    let created;
    for (let attempt = 0; attempt < 10; attempt++) {
      const loginCode = createLoginCode();
      const shopId = crypto.randomUUID();
      const userId = crypto.randomUUID();
      const loginCodeRef = loginCodes.doc(loginCode);
      const registrationRef = system.doc('registration');
      const user = {
        id: userId,
        shopId,
        loginCode,
        name: name.trim(),
        phone: phoneDigits,
        passwordHash,
        role: 'owner',
        active: true,
        createdAt: Date.now()
      };
      created = await db.runTransaction(async transaction => {
        const [existingLogin, registration] = await Promise.all([
          transaction.get(loginCodeRef),
          transaction.get(registrationRef)
        ]);
        if (existingLogin.exists) return null;

        const initialData = registration.exists
          ? {
              shopName: shopName.trim(),
              shopPhone: '',
              smsOverdueTemplate: "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!",
              smsDueTemplate: "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!",
              customers: []
            }
          : { ...data, shopName: shopName.trim() };
        const shopRef = shops.doc(shopId);
        const userRef = users.doc(userId);
        const chunks = splitLedgerData(initialData);
        transaction.create(shopRef, { chunkCount: chunks.length, version: 1, createdAt: Date.now() });
        writeLedgerChunks(transaction, shopId, chunks, 1);
        transaction.create(userRef, user);
        transaction.create(loginCodeRef, { userId });
        if (!registration.exists) {
          transaction.create(registrationRef, { createdAt: Date.now() });
        }
        return { user, initialData };
      });
      if (created) break;
    }

    if (!created) {
      return res.status(503).json({ error: 'Yangi login yaratib bo‘lmadi. Qayta urinib ko‘ring.' });
    }
    setSessionCookie(res, created.user.id);
    res.status(201).json({
      user: {
        id: created.user.id,
        login: created.user.loginCode,
        name: created.user.name,
        phone: created.user.phone,
        role: created.user.role
      },
      data: created.initialData,
      version: 1
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/login', limitLoginAttempts, async (req, res, next) => {
  const login = String(req.body?.login || '').trim();
  const password = normalizePhone(req.body?.password);
  if (!/^\d{5}$/.test(login) || !password) {
    return res.status(400).json({ error: '5 xonali login va telefon raqamidan iborat parolni kiriting.' });
  }
  try {
    const loginSnapshot = await loginCodes.doc(login).get();
    const userId = loginSnapshot.exists ? loginSnapshot.get('userId') : null;
    const userSnapshot = userId ? await users.doc(userId).get() : null;
    const user = userSnapshot && userSnapshot.exists ? userSnapshot.data() : null;
    const valid = user && user.active && await verifyPassword(password, user.passwordHash);
    if (!valid) {
      recordLoginFailure(req);
      return res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
    }
    loginAttempts.delete(req.loginAttemptKey);
    setSessionCookie(res, user.id);
    res.json({ user: { id: user.id, login: user.loginCode, name: user.name, role: user.role } });
  } catch (error) {
    next(error);
  }
});

app.post('/api/logout', (req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

app.get('/api/session', async (req, res, next) => {
  const session = verifySession(cookieValue(req, 'qd_session'));
  if (!session) return res.json({ authenticated: false });
  try {
    const snapshot = await users.doc(session.userId).get();
    const user = snapshot.exists ? snapshot.data() : null;
    if (!user || !user.active) {
      clearSessionCookie(res);
      return res.json({ authenticated: false });
    }
    res.json({
      authenticated: true,
      user: { id: user.id, login: user.loginCode, name: user.name, role: user.role }
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/data', requireUser, async (req, res, next) => {
  try {
    const shop = await readShopLedger(req.user.shopId);
    if (!shop) return res.status(404).json({ error: 'Do‘kon ma’lumoti topilmadi.' });
    res.json(shop);
  } catch (error) {
    next(error);
  }
});

app.put('/api/data', requireUser, async (req, res, next) => {
  const { data, version } = req.body || {};
  if (!validateData(data) || !Number.isSafeInteger(Number(version))) {
    return res.status(400).json({ error: 'Saqlanadigan ma’lumot formati noto‘g‘ri.' });
  }
  try {
    const chunks = splitLedgerData(data);
    const shopRef = shops.doc(req.user.shopId);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(shopRef);
      if (!snapshot.exists) return { missing: true };
      const shop = snapshot.data();
      const currentVersion = Number(shop.version);
      if (currentVersion !== Number(version)) return { conflict: true };
      const nextVersion = currentVersion + 1;
      transaction.update(shopRef, { chunkCount: chunks.length, version: nextVersion });
      writeLedgerChunks(transaction, req.user.shopId, chunks, nextVersion, shop.chunkCount);
      return { version: nextVersion };
    });
    if (result.missing) return res.status(404).json({ error: 'Do‘kon ma’lumoti topilmadi.' });
    if (result.conflict) {
      return res.status(409).json({ error: 'Daftar boshqa foydalanuvchi tomonidan yangilangan. Sahifani yangilab qayta urinib ko‘ring.' });
    }
    res.json({ version: result.version });
  } catch (error) {
    next(error);
  }
});

app.get('/api/helpers', requireUser, requireOwner, async (req, res, next) => {
  try {
    const snapshot = await users.where('shopId', '==', req.user.shopId).get();
    const helpers = snapshot.docs
      .map(document => document.data())
      .filter(user => user.role === 'helper')
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(user => ({
        id: user.id,
        login: user.loginCode,
        name: user.name,
        phone: user.phone,
        active: user.active
      }));
    res.json({ helpers });
  } catch (error) {
    next(error);
  }
});

app.post('/api/helpers', requireUser, requireOwner, async (req, res, next) => {
  const { name, phone } = req.body || {};
  const phoneDigits = validPhone(phone);
  if (typeof name !== 'string' || !name.trim() || !phoneDigits) {
    return res.status(400).json({ error: 'Yordamchi ismi va to‘g‘ri telefon raqami talab qilinadi.' });
  }
  try {
    const passwordHash = await hashPassword(phoneDigits);
    let user;
    for (let attempt = 0; attempt < 10; attempt++) {
      const loginCode = createLoginCode();
      const userId = crypto.randomUUID();
      const loginCodeRef = loginCodes.doc(loginCode);
      user = await db.runTransaction(async transaction => {
        const existingLogin = await transaction.get(loginCodeRef);
        if (existingLogin.exists) return null;
        const newUser = {
          id: userId,
          shopId: req.user.shopId,
          loginCode,
          name: name.trim(),
          phone: phoneDigits,
          passwordHash,
          role: 'helper',
          active: true,
          createdAt: Date.now()
        };
        transaction.create(users.doc(userId), newUser);
        transaction.create(loginCodeRef, { userId });
        return newUser;
      });
      if (user) break;
    }
    if (!user) return res.status(503).json({ error: 'Yangi login yaratib bo‘lmadi. Qayta urinib ko‘ring.' });
    res.status(201).json({
      helper: {
        id: user.id,
        login: user.loginCode,
        name: user.name,
        phone: user.phone,
        active: user.active
      },
      password: phoneDigits
    });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/helpers/:id', requireUser, requireOwner, async (req, res, next) => {
  if (typeof req.body?.active !== 'boolean') {
    return res.status(400).json({ error: 'Hisob holati noto‘g‘ri.' });
  }
  try {
    const helperRef = users.doc(req.params.id);
    const helper = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(helperRef);
      if (!snapshot.exists) return null;
      const user = snapshot.data();
      if (user.shopId !== req.user.shopId || user.role !== 'helper') return null;
      transaction.update(helperRef, { active: req.body.active });
      return { id: user.id, active: req.body.active };
    });
    if (!helper) return res.status(404).json({ error: 'Yordamchi topilmadi.' });
    res.json({ helper });
  } catch (error) {
    next(error);
  }
});

app.get('/healthz', async (req, res, next) => {
  try {
    await checkFirestoreConnection();
    res.status(200).json({ status: 'ok' });
  } catch (error) {
    next(error);
  }
});

app.get(['/', '/index.html'], async (req, res, next) => {
  const session = verifySession(cookieValue(req, 'qd_session'));
  if (!session) return res.sendFile(path.join(__dirname, 'login.html'));
  try {
    const snapshot = await users.doc(session.userId).get();
    if (!snapshot.exists || !snapshot.get('active')) {
      clearSessionCookie(res);
      return res.sendFile(path.join(__dirname, 'login.html'));
    }
    res.sendFile(path.join(__dirname, 'index.html'));
  } catch (error) {
    next(error);
  }
});
app.get('/app.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'app.js'));
});
app.get('/style.css', (req, res) => {
  res.sendFile(path.join(__dirname, 'style.css'));
});
app.get('/login.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'login.html'));
});
app.get('/main.css', (req, res) => {
  res.sendFile(path.join(__dirname, 'main.css'));
});
app.get('/login.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'login.js'));
});
app.get('*path', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.status(404).send('Not found');
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: 'Serverda xatolik yuz berdi.' });
});

checkFirestoreConnection()
  .then(() => app.listen(port, () => console.log(`Qarz Daftari server listening on ${port}`)))
  .catch(error => {
    console.error('Firestore connection failed:', error);
    process.exitCode = 1;
  });
