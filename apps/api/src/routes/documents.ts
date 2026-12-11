import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextFunction, Request, Response, Router } from 'express';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';
import {
  deleteDocumentHard,
  DocumentError,
  getDocumentDetail,
  ingestDocument,
  listDocuments,
} from '../services/documentService';

const router = Router();
router.use(requireAuth);

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.csv']);

const uuidParamSchema = z.string().uuid('Invalid document ID');
const uploadBodySchema = z.object({
  replaceDocumentId: z.string().uuid('Invalid replaceDocumentId').optional(),
});

const storage = multer.diskStorage({
  destination(req, _file, cb) {
    const userDir = path.join(env.UPLOAD_DIR, req.user!.id);
    fs.mkdirSync(userDir, { recursive: true });
    cb(null, userDir);
  },
  filename(_req, file, cb) {
    const safeName = path
      .basename(file.originalname)
      .replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${crypto.randomUUID()}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
  },
  fileFilter(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new DocumentError('Only .pdf, .txt, .md, and .csv files are supported', 400));
      return;
    }
    cb(null, true);
  },
});

function handleSingleUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: `File exceeds ${env.MAX_FILE_SIZE_MB} MB limit` });
      return;
    }
    if (err instanceof DocumentError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed' });
  });
}

router.get('/', async (req: Request, res: Response) => {
  try {
    const documents = await listDocuments(req.user!.id);
    res.status(200).json({ documents });
  } catch (err) {
    console.error('List documents error:', err);
    res.status(500).json({ error: 'Failed to load documents' });
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  const parsedId = uuidParamSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid document ID' });
    return;
  }

  try {
    const document = await getDocumentDetail(req.user!.id, parsedId.data);
    if (!document) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.status(200).json({ document });
  } catch (err) {
    console.error('Get document error:', err);
    res.status(500).json({ error: 'Failed to load document details' });
  }
});

router.post('/upload', handleSingleUpload, async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'A document file is required' });
    return;
  }

  const parsedBody = uploadBodySchema.safeParse({
    replaceDocumentId: req.body?.replaceDocumentId || undefined,
  });

  if (!parsedBody.success) {
    fs.unlink(req.file.path, () => {});
    res.status(400).json({ error: 'Invalid replaceDocumentId' });
    return;
  }

  try {
    const document = await ingestDocument({
      userId: req.user!.id,
      filename: path.basename(req.file.originalname),
      mimeType: req.file.mimetype || 'application/octet-stream',
      fileSize: req.file.size,
      storagePath: req.file.path,
      replaceDocumentId: parsedBody.data.replaceDocumentId,
    });
    res.status(201).json({ document });
  } catch (err) {
    if (err instanceof DocumentError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('Document upload error:', err);
    res.status(500).json({ error: 'Failed to ingest document' });
  }
});

router.delete('/:id', async (req: Request, res: Response) => {
  const parsedId = uuidParamSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid document ID' });
    return;
  }

  try {
    const deleted = await deleteDocumentHard(req.user!.id, parsedId.data);
    if (!deleted) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.status(200).json(deleted);
  } catch (err) {
    console.error('Delete document error:', err);
    res.status(500).json({ error: 'Failed to delete document' });
  }
});

export default router;
