import { Request, Response, Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import {
  askDocumentQuestion,
  ChatError,
  deleteConversation,
  getConversationMessages,
  listConversations,
} from '../services/chatService';

const router = Router();
router.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid conversation ID');

const askSchema = z.object({
  question: z.string().trim().min(1, 'Question cannot be empty').max(4000),
  conversationId: z.string().uuid('Invalid conversationId').optional(),
  documentIds: z.array(z.string().uuid('Invalid documentId')).max(50).optional(),
});

router.get('/conversations', async (req: Request, res: Response) => {
  try {
    const conversations = await listConversations(req.user!.id);
    res.status(200).json({ conversations });
  } catch (err) {
    console.error('List conversations error:', err);
    res.status(500).json({ error: 'Failed to load conversations' });
  }
});

router.get('/conversations/:id/messages', async (req: Request, res: Response) => {
  const parsedId = uuidSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }

  try {
    const messages = await getConversationMessages(req.user!.id, parsedId.data);
    if (!messages) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.status(200).json({ messages });
  } catch (err) {
    console.error('Get conversation messages error:', err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

router.delete('/conversations/:id', async (req: Request, res: Response) => {
  const parsedId = uuidSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }

  try {
    const deleted = await deleteConversation(req.user!.id, parsedId.data);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.status(200).json({ deletedId: parsedId.data });
  } catch (err) {
    console.error('Delete conversation error:', err);
    res.status(500).json({ error: 'Failed to delete conversation' });
  }
});

router.post('/ask', async (req: Request, res: Response) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  try {
    const result = await askDocumentQuestion({
      userId: req.user!.id,
      question: parsed.data.question,
      conversationId: parsed.data.conversationId,
      documentIds: parsed.data.documentIds,
    });
    res.status(200).json(result);
  } catch (err) {
    if (err instanceof ChatError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('Chat ask error:', err);
    res.status(500).json({ error: 'Failed to process question' });
  }
});

export default router;
