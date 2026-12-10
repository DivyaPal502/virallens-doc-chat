import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { query } from '../db/pool';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  created_at: Date;
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const BCRYPT_ROUNDS = 12;

function toPublicUser(row: Pick<UserRow, 'id' | 'name' | 'email' | 'created_at'>): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at.toISOString(),
  };
}

function signToken(user: PublicUser): string {
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
    },
    env.JWT_SECRET,
    options
  );
}

export async function signupUser(
  name: string,
  email: string,
  password: string
): Promise<{ user: PublicUser; token: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const trimmedName = name.trim();

  const existing = await query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1',
    [normalizedEmail]
  );
  if (existing.rows.length > 0) {
    throw new AuthError('An account with this email already exists', 409);
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const inserted = await query<UserRow>(
    `INSERT INTO users (name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, name, email, password_hash, created_at`,
    [trimmedName, normalizedEmail, passwordHash]
  );

  const user = toPublicUser(inserted.rows[0]);
  return { user, token: signToken(user) };
}

export async function loginUser(
  email: string,
  password: string
): Promise<{ user: PublicUser; token: string }> {
  const normalizedEmail = email.trim().toLowerCase();

  const result = await query<UserRow>(
    `SELECT id, name, email, password_hash, created_at
     FROM users
     WHERE email = $1`,
    [normalizedEmail]
  );

  const row = result.rows[0];
  if (!row) {
    throw new AuthError('Invalid email or password', 401);
  }

  const valid = await bcrypt.compare(password, row.password_hash);
  if (!valid) {
    throw new AuthError('Invalid email or password', 401);
  }

  const user = toPublicUser(row);
  return { user, token: signToken(user) };
}

export async function getUserById(userId: string): Promise<PublicUser | null> {
  const result = await query<UserRow>(
    `SELECT id, name, email, password_hash, created_at
     FROM users
     WHERE id = $1`,
    [userId]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return toPublicUser(result.rows[0]);
}
