import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it, mock } from 'node:test';

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
process.env.JWT_SECRET ??= 'test-secret-minimum-32-characters-long';
process.env.NODE_ENV = 'test';

import { createApp } from '../src/app';
import { pool } from '../src/db/pool';

interface MockUser {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  created_at: Date;
}

describe('Phase 1 API — Health & Auth flows (mocked pg pool)', () => {
  let server: http.Server;
  let baseUrl: string;
  const usersByEmail = new Map<string, MockUser>();
  const usersById = new Map<string, MockUser>();

  before(async () => {
    mock.method(pool, 'query', async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT 1')) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }

      if (sql.startsWith('SELECT id FROM users WHERE email = $1')) {
        const user = usersByEmail.get(String(params[0]));
        return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
      }

      if (sql.startsWith('INSERT INTO users')) {
        const [name, email, password_hash] = params as [string, string, string];
        const user: MockUser = {
          id: '11111111-1111-4111-8111-111111111111',
          name,
          email,
          password_hash,
          created_at: new Date('2026-01-01T00:00:00Z'),
        };
        usersByEmail.set(email, user);
        usersById.set(user.id, user);
        return { rows: [user], rowCount: 1 };
      }

      if (sql.includes('FROM users') && sql.includes('WHERE email = $1')) {
        const user = usersByEmail.get(String(params[0]));
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }

      if (sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
        const user = usersById.get(String(params[0]));
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }

      throw new Error(`Unexpected SQL in test mock: ${sql}`);
    });

    const app = createApp();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to resolve test server port');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    usersByEmail.clear();
    usersById.clear();
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    mock.restoreAll();
  });

  it('GET /api/health returns 200 when database responds', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; database: string };
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'connected');
  });

  it('POST /api/auth/signup validates input and rejects short password', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Divya', email: 'divya@example.com', password: '123' }),
    });
    assert.equal(res.status, 400);
  });

  it('supports signup -> /me with httpOnly cookie -> duplicate 409 -> login -> logout', async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Divya Pal',
        email: 'Divya@Example.com',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupBody = (await signupRes.json()) as { user: { email: string; name: string } };
    assert.equal(signupBody.user.email, 'divya@example.com');

    const rawSetCookie = signupRes.headers.get('set-cookie');
    assert.ok(rawSetCookie, 'Expected httpOnly auth cookie on signup');
    assert.match(rawSetCookie, /HttpOnly/i);
    const cookiePair = rawSetCookie.split(';')[0];

    // Authenticated /me succeeds
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as { user: { email: string } };
    assert.equal(meBody.user.email, 'divya@example.com');

    // Unauthenticated /me fails with 401
    const unauthRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(unauthRes.status, 401);

    // Duplicate email rejected with 409
    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Divya Pal',
        email: 'divya@example.com',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Wrong password login rejected with 401
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'divya@example.com',
        password: 'WrongPassword',
      }),
    });
    assert.equal(badLoginRes.status, 401);

    // Valid login succeeds
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'divya@example.com',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(loginRes.status, 200);

    // Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
  });
});
