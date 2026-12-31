import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../server/db.js';
import { hashPassword } from '../server/passwords.js';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error('Imposta ADMIN_EMAIL nel file .env.');
}
if (!password || password.length < 16 || password.length > 128) {
  throw new Error('Imposta ADMIN_PASSWORD nel file .env con almeno 16 caratteri.');
}

const db = getDatabase();
const transaction = await db.transaction('write');
try {
  const bootstrap = await transaction.execute({
    sql: "SELECT setting_value FROM app_settings WHERE setting_key = 'initial_admin_created'",
    args: []
  });
  if (bootstrap.rows.length) {
    throw new Error('L’amministratore iniziale è già stato creato. Non ripetere il bootstrap.');
  }

  const passwordHash = await hashPassword(password);
  const now = Math.floor(Date.now() / 1000);
  const existing = await transaction.execute({
    sql: 'SELECT id FROM users WHERE email = ? LIMIT 1',
    args: [email]
  });
  let userId = existing.rows[0]?.id;

  if (userId) {
    await transaction.execute({
      sql: "UPDATE users SET password_hash = ?, role = 'admin', email_verified = 1 WHERE id = ?",
      args: [passwordHash, userId]
    });
  } else {
    userId = randomUUID();
    await transaction.execute({
      sql: `INSERT INTO users (id, email, full_name, password_hash, role, email_verified, created_at)
            VALUES (?, ?, 'Amministratore', ?, 'admin', 1, ?)`,
      args: [userId, email, passwordHash, now]
    });
  }

  await transaction.execute({
    sql: "INSERT INTO app_settings (setting_key, setting_value) VALUES ('initial_admin_created', ?)",
    args: [userId]
  });
  await transaction.commit();
  console.log(`Amministratore iniziale configurato: ${email}`);
} catch (error) {
  await transaction.rollback();
  throw error;
}
