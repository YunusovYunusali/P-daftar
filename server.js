'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { Pool } = require('pg');

const app = express();
const port = Number(process.env.PORT) || 3000;
const sessionSecret = process.env.SESSION_SECRET;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be set to a random value of at least 32 characters.');
}
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set.');
}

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
    const result = await pool.query(
      'SELECT id, shop_id, login_code, name, phone, role, active FROM users WHERE id = $1',
      [session.userId]
    );
    const user = result.rows[0];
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

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shops (
      id UUID PRIMARY KEY,
      data JSONB NOT NULL,
      version BIGINT NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY,
      shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      login_code CHAR(5) NOT NULL UNIQUE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'helper')),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS users_shop_id_idx ON users(shop_id);
  `);
}

app.post('/api/setup', limitRegistrations, async (req, res, next) => {
  const { name, phone, shopName, data } = req.body || {};
  const phoneDigits = validPhone(phone);
  if (typeof name !== 'string' || !name.trim() || !phoneDigits ||
      typeof shopName !== 'string' || !shopName.trim() || !validateData(data)) {
    return res.status(400).json({ error: 'Do‘kon nomi, ism, to‘g‘ri telefon raqami va ma’lumotlar talab qilinadi.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [72819402]);
    const existingShop = await client.query('SELECT 1 FROM shops LIMIT 1');
    const shopId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    let loginCode = '';
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = createLoginCode();
      const existingLogin = await client.query('SELECT 1 FROM users WHERE login_code = $1', [candidate]);
      if (!existingLogin.rowCount) {
        loginCode = candidate;
        break;
      }
    }
    if (!loginCode) {
      await client.query('ROLLBACK');
      return res.status(503).json({ error: 'Yangi login yaratib bo‘lmadi. Qayta urinib ko‘ring.' });
    }
    const passwordHash = await hashPassword(phoneDigits);
    const initialData = existingShop.rowCount
      ? {
          shopName: shopName.trim(),
          shopPhone: '',
          smsOverdueTemplate: "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!",
          smsDueTemplate: "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!",
          customers: []
        }
      : { ...data, shopName: shopName.trim() };
    await client.query('INSERT INTO shops (id, data) VALUES ($1, $2)', [shopId, initialData]);
    await client.query(
      'INSERT INTO users (id, shop_id, login_code, name, phone, password_hash, role) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [userId, shopId, loginCode, name.trim(), phoneDigits, passwordHash, 'owner']
    );
    await client.query('COMMIT');
    setSessionCookie(res, userId);
    res.status(201).json({
      user: { id: userId, login: loginCode, name: name.trim(), phone: phoneDigits, role: 'owner' },
      data: initialData,
      version: 1
    });
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/login', limitLoginAttempts, async (req, res, next) => {
  const login = String(req.body?.login || '').trim();
  const password = normalizePhone(req.body?.password);
  if (!/^\d{5}$/.test(login) || !password) {
    return res.status(400).json({ error: '5 xonali login va telefon raqamidan iborat parolni kiriting.' });
  }
  try {
    const result = await pool.query(
      'SELECT id, shop_id, login_code, name, phone, password_hash, role, active FROM users WHERE login_code = $1',
      [login]
    );
    const user = result.rows[0];
    const valid = user && user.active && await verifyPassword(password, user.password_hash);
    if (!valid) {
      recordLoginFailure(req);
      return res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
    }
    loginAttempts.delete(req.loginAttemptKey);
    setSessionCookie(res, user.id);
    res.json({ user: { id: user.id, login: user.login_code, name: user.name, role: user.role } });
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
    const result = await pool.query(
      'SELECT id, login_code, name, role, active FROM users WHERE id = $1',
      [session.userId]
    );
    const user = result.rows[0];
    if (!user || !user.active) {
      clearSessionCookie(res);
      return res.json({ authenticated: false });
    }
    res.json({
      authenticated: true,
      user: { id: user.id, login: user.login_code, name: user.name, role: user.role }
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/data', requireUser, async (req, res, next) => {
  try {
    const result = await pool.query('SELECT data, version FROM shops WHERE id = $1', [req.user.shop_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Do‘kon ma’lumoti topilmadi.' });
    res.json({ data: result.rows[0].data, version: Number(result.rows[0].version) });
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
    const result = await pool.query(
      'UPDATE shops SET data = $1, version = version + 1 WHERE id = $2 AND version = $3 RETURNING version',
      [data, req.user.shop_id, Number(version)]
    );
    if (!result.rowCount) {
      return res.status(409).json({ error: 'Daftar boshqa foydalanuvchi tomonidan yangilangan. Sahifani yangilab qayta urinib ko‘ring.' });
    }
    res.json({ version: Number(result.rows[0].version) });
  } catch (error) {
    next(error);
  }
});

app.get('/api/helpers', requireUser, requireOwner, async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, login_code AS login, name, phone, active FROM users WHERE shop_id = $1 AND role = $2 ORDER BY created_at',
      [req.user.shop_id, 'helper']
    );
    res.json({ helpers: result.rows });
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
      try {
        const result = await pool.query(
          'INSERT INTO users (id, shop_id, login_code, name, phone, password_hash, role) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, login_code AS login, name, phone, active',
          [crypto.randomUUID(), req.user.shop_id, loginCode, name.trim(), phoneDigits, passwordHash, 'helper']
        );
        user = result.rows[0];
        break;
      } catch (error) {
        if (error.code !== '23505') throw error;
      }
    }
    if (!user) return res.status(503).json({ error: 'Yangi login yaratib bo‘lmadi. Qayta urinib ko‘ring.' });
    res.status(201).json({ helper: user, password: phoneDigits });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/helpers/:id', requireUser, requireOwner, async (req, res, next) => {
  if (typeof req.body?.active !== 'boolean') {
    return res.status(400).json({ error: 'Hisob holati noto‘g‘ri.' });
  }
  try {
    const result = await pool.query(
      'UPDATE users SET active = $1 WHERE id = $2 AND shop_id = $3 AND role = $4 RETURNING id, active',
      [req.body.active, req.params.id, req.user.shop_id, 'helper']
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Yordamchi topilmadi.' });
    res.json({ helper: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.get('/healthz', async (req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ok' });
  } catch (error) {
    next(error);
  }
});

app.get(['/', '/index.html'], async (req, res, next) => {
  const session = verifySession(cookieValue(req, 'qd_session'));
  if (!session) return res.sendFile(path.join(__dirname, 'login.html'));
  try {
    const result = await pool.query('SELECT active FROM users WHERE id = $1', [session.userId]);
    if (!result.rows[0] || !result.rows[0].active) {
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

initializeDatabase()
  .then(() => app.listen(port, () => console.log(`Qarz Daftari server listening on ${port}`)))
  .catch(error => {
    console.error('Database initialization failed:', error);
    process.exitCode = 1;
  });
