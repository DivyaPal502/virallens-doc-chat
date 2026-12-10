import { env } from './config/env';
import { pool } from './db/pool';
import { createApp } from './app';

const app = createApp();

const server = app.listen(env.API_PORT, () => {
  console.log(`API server listening on http://localhost:${env.API_PORT}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
