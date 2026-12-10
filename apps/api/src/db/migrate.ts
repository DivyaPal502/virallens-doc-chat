import fs from 'fs';
import path from 'path';
import { pool, withTransaction } from './pool';

async function migrate(): Promise<void> {
  const schemaPath = path.resolve(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf-8');

  await withTransaction(async (client) => {
    await client.query(sql);
  });

  console.log('Database migration completed successfully.');
}

migrate()
  .catch((err) => {
    console.error('Database migration failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
