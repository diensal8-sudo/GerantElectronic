import 'dotenv/config';
import { createClient } from '@libsql/client';

let client;

export function getDatabase() {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (!url || !authToken) {
    const error = new Error('Configurazione Turso mancante: imposta TURSO_DATABASE_URL e TURSO_AUTH_TOKEN.');
    error.statusCode = 503;
    throw error;
  }

  if (!client) {
    client = createClient({ url, authToken });
  }
  return client;
}

export function isDatabaseConfigured() {
  return Boolean(process.env.TURSO_DATABASE_URL?.trim() && process.env.TURSO_AUTH_TOKEN?.trim());
}
