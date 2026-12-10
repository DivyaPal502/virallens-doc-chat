import { Request, Response, Router } from 'express';
import { query } from '../db/pool';

const router = Router();

router.get('/', async (_req: Request, res: Response) => {
  try {
    await query('SELECT 1');
    res.status(200).json({ status: 'ok', database: 'connected' });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(503).json({ status: 'degraded', database: 'disconnected' });
  }
});

export default router;
