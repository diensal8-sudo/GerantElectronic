import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getDatabase } from '../server/db.js';

const schemaPath = new URL('../turso/schema.sql', import.meta.url);
const schema = await readFile(fileURLToPath(schemaPath), 'utf8');
const statements = schema
  .split(';')
  .map((statement) => statement.trim())
  .filter(Boolean)
  .map((sql) => ({ sql, args: [] }));

const db = getDatabase();
await db.batch(statements, 'write');
console.log(`Schema Turso creata o verificata (${statements.length} istruzioni).`);
