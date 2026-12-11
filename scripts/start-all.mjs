import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');
const envExamplePath = path.join(rootDir, '.env.example');

function ensureEnvFile() {
  if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
    fs.copyFileSync(envExamplePath, envPath);
    console.log('Created .env from .env.example (edit it to add OPENAI_API_KEY or GEMINI_API_KEY).');
  }
}

function run(command) {
  execSync(command, { cwd: rootDir, stdio: 'inherit' });
}

function waitForPostgres(maxAttempts = 30) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      execSync('docker exec virallens-postgres pg_isready -U virallens -d virallens_docs', {
        cwd: rootDir,
        stdio: 'ignore',
      });
      return;
    } catch {
      if (attempt === maxAttempts) {
        throw new Error('PostgreSQL container did not become ready in time.');
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
  }
}

async function main() {
  ensureEnvFile();

  console.log('1/3 Starting PostgreSQL (pgvector) via Docker Compose...');
  run('docker compose up -d postgres');

  console.log('2/3 Waiting for PostgreSQL and applying migrations...');
  waitForPostgres();
  run('npm run db:migrate');

  console.log('3/3 Starting Express API (http://localhost:4000) and Next.js Web (http://localhost:3000)...');
  const child = spawn('npm', ['run', 'dev'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error('\nStartup failed:', err instanceof Error ? err.message : err);
  console.error('Make sure Docker Desktop is running and port 5432 is free.');
  process.exit(1);
});
