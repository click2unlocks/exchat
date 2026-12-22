import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { hasCommunicationHistory, isConversationMember } from '../services/privacy.js';
import { createSignedMediaUrl } from '../services/supabaseStorage.js';

const router = Router();

router.get('/avatars/:userId', requireAuth, async (req, res) => {
  const { rows } = await pool.query('SELECT profile_picture FROM users WHERE id = $1', [
    req.params.userId,
  ]);
  if (!rows[0]?.profile_picture) return res.status(404).end();
  const signedUrl = await createSignedMediaUrl(rows[0].profile_picture, 300);
  return res.redirect(signedUrl);
});

router.get('/stories/:storyId', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT user_id, media_path, expires_at FROM stories WHERE id = $1`,
    [req.params.storyId]
  );
  const story = rows[0];
  if (!story || new Date(story.expires_at) <= new Date()) {
    return res.status(404).json({ error: 'Story tidak tersedia' });
  }

  const allowed = await hasCommunicationHistory(req.user.id, story.user_id);
  if (!allowed) {
    return res.status(403).json({ error: 'Akses media story ditolak' });
  }

  const signedUrl = await createSignedMediaUrl(story.media_path, 120);
  return res.redirect(signedUrl);
});

router.get('/messages/:messageId', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT conversation_id, media_path FROM messages WHERE id = $1`,
    [req.params.messageId]
  );
  const msg = rows[0];
  if (!msg?.media_path) return res.status(404).end();

  if (!(await isConversationMember(msg.conversation_id, req.user.id))) {
    return res.status(403).json({ error: 'Akses media pesan ditolak' });
  }

  const signedUrl = await createSignedMediaUrl(msg.media_path, 120);
  return res.redirect(signedUrl);
});

export default router;
