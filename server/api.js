import 'dotenv/config';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import nodemailer from 'nodemailer';
import { getDatabase, isDatabaseConfigured } from './db.js';
import { hashPassword, verifyPassword } from './passwords.js';

const SESSION_COOKIE = 'ge_session';
const SESSION_LIFETIME = 30 * 24 * 60 * 60;
const PASSWORD_RESET_LIFETIME = 60 * 60;
const MAX_BODY_BYTES = 256 * 1024;
const DUMMY_PASSWORD_HASH = hashPassword('not-a-real-user-password');

class ApiError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function json(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.end(JSON.stringify(payload));
}

function secureCookie(req) {
  return process.env.NODE_ENV === 'production' ||
    String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
}

function setSessionCookie(req, res, token) {
  const secure = secureCookie(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_LIFETIME}${secure}`
  );
}

function clearSessionCookie(req, res) {
  const secure = secureCookie(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function readCookie(req, cookieName) {
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader !== 'string') return null;
  const entry = cookieHeader.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  return entry ? entry.slice(cookieName.length + 1) : null;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role
  };
}

function appBaseUrl() {
  const value = process.env.APP_BASE_URL?.trim();
  if (!value) throw new ApiError(503, 'APP_BASE_URL non è configurato sul server.');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError(503, 'APP_BASE_URL non è un URL valido.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new ApiError(503, 'APP_BASE_URL deve usare HTTP o HTTPS.');
  }
  return url.origin;
}

async function readJson(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'object' && req.body !== null) return req.body;
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        throw new ApiError(400, 'Il corpo della richiesta non è JSON valido.');
      }
    }
  }

  const declaredLength = Number(req.headers['content-length'] ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new ApiError(413, 'La richiesta è troppo grande.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new ApiError(413, 'La richiesta è troppo grande.');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'Il corpo della richiesta non è JSON valido.');
  }
}

function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (typeof origin !== 'string') {
    throw new ApiError(403, 'Richiesta non autorizzata.');
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
  const protocol = forwardedProto || (req.socket?.encrypted ? 'https' : 'http');
  const host = forwardedHost || req.headers.host;
  if (!host) throw new ApiError(403, 'Richiesta non autorizzata.');

  let requestOrigin;
  let suppliedOrigin;
  try {
    requestOrigin = new URL(`${protocol}://${host}`).origin;
    suppliedOrigin = new URL(origin).origin;
  } catch {
    throw new ApiError(403, 'Richiesta non autorizzata.');
  }
  if (requestOrigin !== suppliedOrigin) {
    throw new ApiError(403, 'Richiesta non autorizzata.');
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string') throw new ApiError(400, 'Inserisci un indirizzo email valido.');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'Inserisci un indirizzo email valido.');
  }
  return email;
}

function validatePassword(value, fieldName = 'La password') {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) {
    throw new ApiError(400, `${fieldName} deve contenere da 12 a 128 caratteri.`);
  }
  return value;
}

function clientAddress(req) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

async function enforceRateLimit(db, req, scope, subject, maxAttempts, windowSeconds) {
  const key = sha256(`${scope}|${subject}|${clientAddress(req)}`);
  const now = Math.floor(Date.now() / 1000);
  const resetAt = now + windowSeconds;
  const result = await db.execute({
    sql: `INSERT INTO auth_rate_limits (rate_key, attempts, reset_at)
          VALUES (?, 1, ?)
          ON CONFLICT(rate_key) DO UPDATE SET
            attempts = CASE WHEN reset_at <= ? THEN 1 ELSE attempts + 1 END,
            reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
          RETURNING attempts, reset_at`,
    args: [key, resetAt, now, now, resetAt]
  });
  if (Number(result.rows[0]?.attempts) > maxAttempts) {
    throw new ApiError(429, 'Troppi tentativi. Riprova più tardi.');
  }
  return key;
}

async function createSession(db, req, res, user) {
  const token = randomBytes(32).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  await db.execute({
    sql: 'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    args: [sha256(token), user.id, now + SESSION_LIFETIME, now]
  });
  await db.execute({ sql: 'DELETE FROM sessions WHERE expires_at <= ?', args: [now] });
  setSessionCookie(req, res, token);
}

async function getAuthenticatedUser(db, req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const now = Math.floor(Date.now() / 1000);
  const result = await db.execute({
    sql: `SELECT users.id, users.email, users.full_name, users.role, sessions.token_hash
          FROM sessions JOIN users ON users.id = sessions.user_id
          WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
    args: [sha256(token), now]
  });
  return result.rows[0] ?? null;
}

async function requireUser(db, req) {
  const user = await getAuthenticatedUser(db, req);
  if (!user) throw new ApiError(401, 'Accedi per continuare.');
  return user;
}

async function requireAdmin(db, req) {
  const user = await requireUser(db, req);
  if (user.role !== 'admin') throw new ApiError(403, 'Questa operazione è riservata agli amministratori.');
  return user;
}

function emailTransport() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM?.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  if (!host || !user || !password || !from || !Number.isInteger(port)) {
    throw new ApiError(503, 'Recupero password non configurato: completa le variabili SMTP del server.');
  }
  return {
    transport: nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      auth: { user, pass: password }
    }),
    from
  };
}

async function sendVerificationEmail(db, user, newEmail, mail) {
  const link = new URL('/', appBaseUrl());
  const token = randomBytes(32).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const tokenHash = sha256(token);
  await db.execute({
    sql: 'DELETE FROM email_verifications WHERE user_id = ?',
    args: [user.id]
  });
  await db.execute({
    sql: 'INSERT INTO email_verifications (token_hash, user_id, new_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    args: [tokenHash, user.id, newEmail, now + 24 * 60 * 60, now]
  });
  link.hash = `verify=${token}`;
  try {
    await mail.transport.sendMail({
      from: mail.from,
      to: newEmail,
      subject: 'Conferma il tuo indirizzo email',
      text: `Per confermare l'indirizzo email, apri questo link (valido per 24 ore): ${link.toString()}`
    });
  } catch (error) {
    console.error('Invio email di verifica fallito:', error);
    await db.execute({
      sql: 'DELETE FROM email_verifications WHERE token_hash = ?',
      args: [tokenHash]
    });
    throw new ApiError(503, 'Non è stato possibile inviare l’email. Verifica la configurazione SMTP.');
  }
}

function validateProduct(product) {
  if (!product || typeof product !== 'object' || Array.isArray(product)) {
    throw new ApiError(400, 'Dati prodotto non validi.');
  }
  const id = product.id;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    throw new ApiError(400, 'Identificativo prodotto non valido.');
  }
  if (
    typeof product.name !== 'string' || !product.name.trim() || product.name.length > 200 ||
    typeof product.category !== 'string' || !product.category.trim() || product.category.length > 100 ||
    !Number.isFinite(product.price) || product.price < 0 ||
    typeof product.description !== 'string' || !product.description.trim() || product.description.length > 20000
  ) {
    throw new ApiError(400, 'Nome, categoria, prezzo e descrizione del prodotto sono obbligatori e devono essere validi.');
  }
  if (product.originalPrice !== null && product.originalPrice !== undefined &&
      (!Number.isFinite(product.originalPrice) || product.originalPrice < 0)) {
    throw new ApiError(400, 'Prezzo di listino non valido.');
  }
  if (!Array.isArray(product.images) || product.images.length === 0 || product.images.length > 20) {
    throw new ApiError(400, 'Aggiungi almeno un URL immagine valido.');
  }
  for (const image of product.images) {
    let parsed;
    try {
      parsed = new URL(image);
    } catch {
      throw new ApiError(400, 'Gli URL delle immagini non sono validi.');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new ApiError(400, 'Le immagini devono usare URL HTTP o HTTPS pubblici.');
    }
  }
  if (product.videoUrl) {
    let parsed;
    try {
      parsed = new URL(product.videoUrl);
    } catch {
      throw new ApiError(400, 'URL video non valido.');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new ApiError(400, 'Il video deve usare un URL HTTP o HTTPS pubblico.');
    }
  }
  return product;
}

async function handleRequest(req, res) {
  const method = req.method ?? 'GET';
  const originCheckMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  if (originCheckMethods.has(method)) assertSameOrigin(req);

  const url = new URL(req.url ?? '/', 'http://localhost');
  const routedPath = url.searchParams.get('__route');
  const pathname = (routedPath ? `/api/${routedPath.replace(/^\/+/, '')}` : url.pathname)
    .replace(/\/+$/, '') || '/';

  if (method === 'GET' && pathname === '/api/status') {
    json(res, 200, { configured: isDatabaseConfigured() });
    return;
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const db = getDatabase();
    const user = await getAuthenticatedUser(db, req);
    json(res, 200, { user: user ? publicUser(user) : null });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    const db = getDatabase();
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const password = validatePassword(body.password);
    const mail = emailTransport();
    if (typeof body.fullName !== 'string' || !body.fullName.trim() || body.fullName.length > 100) {
      throw new ApiError(400, 'Inserisci un nome valido (massimo 100 caratteri).');
    }
    await enforceRateLimit(db, req, 'register', email, 5, 60 * 60);
    const passwordHash = await hashPassword(password);
    const now = Math.floor(Date.now() / 1000);
    const result = await db.execute({
      sql: `INSERT INTO users (id, email, full_name, password_hash, role, created_at)
            VALUES (?, ?, ?, ?, 'customer', ?)
            ON CONFLICT(email) DO NOTHING
            RETURNING id, email, full_name, role`,
      args: [randomUUID(), email, body.fullName.trim(), passwordHash, now]
    });
    const user = result.rows[0];
    if (!user) throw new ApiError(409, 'Esiste già un account con questo indirizzo email.');
    await sendVerificationEmail(db, user, email, mail);
    json(res, 201, {
      message: 'Registrazione completata. Controlla la tua email per confermare l’account.'
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/resend-verification') {
    const db = getDatabase();
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const mail = emailTransport();
    await enforceRateLimit(db, req, 'verify', email, 3, 60 * 60);
    const result = await db.execute({
      sql: 'SELECT id, email FROM users WHERE email = ? AND email_verified = 0 LIMIT 1',
      args: [email]
    });
    if (result.rows[0]) {
      await sendVerificationEmail(db, result.rows[0], email, mail);
    }
    json(res, 200, {
      message: 'Se l’account esiste e deve ancora essere confermato, riceverai un nuovo link.'
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/verify-email') {
    const db = getDatabase();
    const body = await readJson(req);
    if (typeof body.token !== 'string' || body.token.length < 32 || body.token.length > 128) {
      throw new ApiError(400, 'Il link di conferma non è valido o è scaduto.');
    }
    const now = Math.floor(Date.now() / 1000);
    const tx = await db.transaction('write');
    let userId;
    try {
      const verification = await tx.execute({
        sql: 'SELECT user_id, new_email FROM email_verifications WHERE token_hash = ? AND expires_at > ?',
        args: [sha256(body.token), now]
      });
      const row = verification.rows[0];
      if (!row) throw new ApiError(400, 'Il link di conferma non è valido o è scaduto.');
      const existing = await tx.execute({
        sql: 'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
        args: [row.new_email, row.user_id]
      });
      if (existing.rows.length) throw new ApiError(409, 'Questo indirizzo email è già associato a un altro account.');
      await tx.execute({
        sql: 'UPDATE users SET email = ?, email_verified = 1 WHERE id = ?',
        args: [row.new_email, row.user_id]
      });
      await tx.execute({
        sql: 'DELETE FROM email_verifications WHERE user_id = ?',
        args: [row.user_id]
      });
      userId = row.user_id;
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }
    const userResult = await db.execute({
      sql: 'SELECT id, email, full_name, role FROM users WHERE id = ?',
      args: [userId]
    });
    const user = userResult.rows[0];
    await createSession(db, req, res, user);
    json(res, 200, { user: publicUser(user) });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const db = getDatabase();
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    if (typeof body.password !== 'string' || body.password.length > 128) {
      throw new ApiError(401, 'Email o password non corretti.');
    }
    const rateKey = await enforceRateLimit(db, req, 'login', email, 8, 15 * 60);
    const result = await db.execute({
      sql: 'SELECT id, email, full_name, password_hash, role, email_verified FROM users WHERE email = ? LIMIT 1',
      args: [email]
    });
    const user = result.rows[0];
    const passwordHash = user?.password_hash ?? await DUMMY_PASSWORD_HASH;
    const isValid = await verifyPassword(body.password, passwordHash);
    if (!user || !isValid) throw new ApiError(401, 'Email o password non corretti.');
    if (Number(user.email_verified) !== 1) {
      throw new ApiError(403, 'Conferma l’indirizzo email dal link che ti abbiamo inviato.');
    }
    await db.execute({ sql: 'DELETE FROM auth_rate_limits WHERE rate_key = ?', args: [rateKey] });
    await createSession(db, req, res, user);
    json(res, 200, { user: publicUser(user) });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const db = getDatabase();
    const token = readCookie(req, SESSION_COOKIE);
    if (token) {
      await db.execute({
        sql: 'DELETE FROM sessions WHERE token_hash = ?',
        args: [sha256(token)]
      });
    }
    clearSessionCookie(req, res);
    json(res, 200, { success: true });
    return;
  }

  if (method === 'PUT' && pathname === '/api/auth/account') {
    const db = getDatabase();
    const user = await requireUser(db, req);
    const body = await readJson(req);
    if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 128) {
      throw new ApiError(400, 'Inserisci la password attuale per confermare la modifica.');
    }
    const accountResult = await db.execute({
      sql: 'SELECT password_hash FROM users WHERE id = ?',
      args: [user.id]
    });
    if (!accountResult.rows[0] || !(await verifyPassword(body.currentPassword, accountResult.rows[0].password_hash))) {
      throw new ApiError(401, 'La password attuale non è corretta.');
    }

    const updates = [];
    const args = [];
    let emailVerificationRequested = false;
    if (body.email !== undefined) {
      const email = normalizeEmail(body.email);
      if (email !== user.email) {
        const existing = await db.execute({
          sql: 'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
          args: [email, user.id]
        });
        if (existing.rows.length) throw new ApiError(409, 'Esiste già un account con questo indirizzo email.');
        const mail = emailTransport();
        await sendVerificationEmail(db, user, email, mail);
        emailVerificationRequested = true;
      }
    }
    if (body.password !== undefined) {
      const password = validatePassword(body.password, 'La nuova password');
      updates.push('password_hash = ?');
      args.push(await hashPassword(password));
    }
    if (!updates.length && !emailVerificationRequested) {
      throw new ApiError(400, 'Non ci sono modifiche da salvare.');
    }

    if (updates.length) {
      args.push(user.id);
      await db.execute({
        sql: `UPDATE users SET ${updates.join(', ')} WHERE id = ?`,
        args
      });
    }
    if (body.password !== undefined) {
      await db.execute({
        sql: 'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?',
        args: [user.id, user.token_hash]
      });
    }
    const updated = await db.execute({
      sql: 'SELECT id, email, full_name, role FROM users WHERE id = ?',
      args: [user.id]
    });
    json(res, 200, {
      user: publicUser(updated.rows[0]),
      message: body.email && body.email !== user.email
        ? 'Ti abbiamo inviato un link per confermare il nuovo indirizzo email.'
        : 'Account aggiornato.'
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/forgot-password') {
    const db = getDatabase();
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const rateKey = await enforceRateLimit(db, req, 'reset', email, 3, 60 * 60);
    const mail = emailTransport();
    const result = await db.execute({
      sql: 'SELECT id, email FROM users WHERE email = ? LIMIT 1',
      args: [email]
    });
    const user = result.rows[0];
    if (user) {
      const resetUrl = new URL('/', appBaseUrl());
      const token = randomBytes(32).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      await db.execute({
        sql: 'INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
        args: [sha256(token), user.id, now + PASSWORD_RESET_LIFETIME, now]
      });
      await db.execute({
        sql: 'DELETE FROM password_resets WHERE user_id = ? AND token_hash <> ?',
        args: [user.id, sha256(token)]
      });
      resetUrl.hash = `reset=${token}`;
      try {
        await mail.transport.sendMail({
          from: mail.from,
          to: user.email,
          subject: 'Reimposta la password di Gerant Electronic',
          text: `Per reimpostare la password, apri questo link (valido per un'ora): ${resetUrl.toString()}`
        });
      } catch (error) {
        console.error('Invio email recupero password fallito:', error);
        await db.execute({
          sql: 'DELETE FROM password_resets WHERE token_hash = ?',
          args: [sha256(token)]
        });
        throw new ApiError(503, 'Non è stato possibile inviare l’email di recupero. Verifica la configurazione SMTP.');
      }
    }
    await db.execute({ sql: 'DELETE FROM auth_rate_limits WHERE rate_key = ?', args: [rateKey] });
    json(res, 200, { message: 'Se l’indirizzo è registrato, riceverai un link per reimpostare la password.' });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/reset-password') {
    const db = getDatabase();
    const body = await readJson(req);
    if (typeof body.token !== 'string' || body.token.length < 32 || body.token.length > 128) {
      throw new ApiError(400, 'Il link di recupero non è valido o è scaduto.');
    }
    const password = validatePassword(body.password, 'La nuova password');
    const passwordHash = await hashPassword(password);
    const now = Math.floor(Date.now() / 1000);
    const tx = await db.transaction('write');
    try {
      const result = await tx.execute({
        sql: 'SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?',
        args: [sha256(body.token), now]
      });
      const reset = result.rows[0];
      if (!reset) throw new ApiError(400, 'Il link di recupero non è valido o è scaduto.');
      await tx.execute({
        sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
        args: [passwordHash, reset.user_id]
      });
      await tx.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [reset.user_id] });
      await tx.execute({ sql: 'DELETE FROM password_resets WHERE user_id = ?', args: [reset.user_id] });
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }
    json(res, 200, { success: true });
    return;
  }

  if (method === 'GET' && pathname === '/api/products') {
    const db = getDatabase();
    const result = await db.execute({
      sql: 'SELECT id, product_json, is_deleted FROM products',
      args: []
    });
    const products = result.rows.map((row) => ({
      id: row.id,
      product: row.product_json ? JSON.parse(row.product_json) : null,
      is_deleted: Number(row.is_deleted) === 1
    }));
    json(res, 200, { products });
    return;
  }

  if (method === 'POST' && pathname === '/api/products') {
    const db = getDatabase();
    const admin = await requireAdmin(db, req);
    const product = validateProduct(await readJson(req));
    const now = Math.floor(Date.now() / 1000);
    await db.execute({
      sql: `INSERT INTO products (id, product_json, is_deleted, created_by, updated_at)
            VALUES (?, ?, 0, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              product_json = excluded.product_json,
              is_deleted = 0,
              created_by = excluded.created_by,
              updated_at = excluded.updated_at`,
      args: [product.id, JSON.stringify(product), admin.id, now]
    });
    json(res, 201, { product });
    return;
  }

  const productMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
  if (productMatch && (method === 'PUT' || method === 'DELETE')) {
    const db = getDatabase();
    const admin = await requireAdmin(db, req);
    let productId;
    try {
      productId = decodeURIComponent(productMatch[1]);
    } catch {
      throw new ApiError(400, 'Identificativo prodotto non valido.');
    }
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
      throw new ApiError(400, 'Identificativo prodotto non valido.');
    }
    const now = Math.floor(Date.now() / 1000);
    if (method === 'PUT') {
      const product = validateProduct({ ...(await readJson(req)), id: productId });
      await db.execute({
        sql: `INSERT INTO products (id, product_json, is_deleted, created_by, updated_at)
              VALUES (?, ?, 0, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                product_json = excluded.product_json,
                is_deleted = 0,
                created_by = excluded.created_by,
                updated_at = excluded.updated_at`,
        args: [productId, JSON.stringify(product), admin.id, now]
      });
      json(res, 200, { product });
      return;
    }
    await db.execute({
      sql: `INSERT INTO products (id, product_json, is_deleted, created_by, updated_at)
            VALUES (?, NULL, 1, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              product_json = NULL,
              is_deleted = 1,
              created_by = excluded.created_by,
              updated_at = excluded.updated_at`,
      args: [productId, admin.id, now]
    });
    json(res, 200, { success: true });
    return;
  }

  throw new ApiError(404, 'Endpoint non trovato.');
}

export async function handleApiRequest(req, res) {
  try {
    await handleRequest(req, res);
  } catch (error) {
    if (res.writableEnded) return;
    if (error instanceof ApiError || Number.isInteger(error?.statusCode)) {
      json(res, error.statusCode, { error: error.message });
      return;
    }
    console.error('Errore API:', error);
    json(res, 500, { error: 'Errore interno del server. Riprova più tardi.' });
  }
}
