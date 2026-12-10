import { CookieOptions, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { AUTH_COOKIE_NAME, requireAuth } from '../middleware/auth';
import { AuthError, getUserById, loginUser, signupUser } from '../services/authService';

const router = Router();

const signupSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

router.post('/signup', async (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  try {
    const { user, token } = await signupUser(
      parsed.data.name,
      parsed.data.email,
      parsed.data.password
    );
    res.cookie(AUTH_COOKIE_NAME, token, cookieOptions);
    res.status(201).json({ user });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('Signup error:', err);
    res.status(500).json({ error: 'Failed to create account' });
  }
});

router.post('/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  try {
    const { user, token } = await loginUser(parsed.data.email, parsed.data.password);
    res.cookie(AUTH_COOKIE_NAME, token, cookieOptions);
    res.status(200).json({ user });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to log in' });
  }
});

router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
  res.status(200).json({ ok: true });
});

router.get('/me', requireAuth, async (req: Request, res: Response) => {
  const user = await getUserById(req.user!.id);
  if (!user) {
    res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
    res.status(401).json({ error: 'Session user no longer exists' });
    return;
  }
  res.status(200).json({ user });
});

export default router;
