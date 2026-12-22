import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { isConversationMember } from '../services/privacy.js';
import { uploadPrivateMedia } from '../services/supabaseStorage.js';

const router = Router();
const uploadMsgMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: (Number(process.env.MAX_MEDIA_MB) || 25) * 1024 * 1024 },
});

router.post('/direct', requireAuth, async (req, res) => {
  const { target_user_id } = req.body || {};
  if (!target_user_id || target_user_id === req.user.id) {
    return res.status(400).json({ error: 'Target pengguna tidak valid' });
  }

  const existing = await pool.query(
    `SELECT c.id
     FROM conversations c
     JOIN conversation_participants cp1 ON cp1.conversation_id = c.id AND cp1.user_id = $1
     JOIN conversation_participants cp2 ON cp2.conversation_id = c.id AND cp2.user_id = $2
     LIMIT 1`,
    [req.user.id, target_user_id]
  );

  if (existing.rows[0]) {
    return res.json({ conversation_id: existing.rows[0].id });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const conv = await client.query('INSERT INTO conversations DEFAULT VALUES RETURNING id');
    const convId = conv.rows[0].id;
    await client.query(
      `INSERT INTO conversation_participants (conversation_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [convId, req.user.id, target_user_id]
    );
    await client.query('COMMIT');
    return res.status(201).json({ conversation_id: convId });
  } catch {
    await client.query('ROLLBACK');
    return res.status(500).json({ error: 'Gagal membuat percakapan' });
  } finally {
    client.release();
  }
});

router.get('/', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       c.id,
       peer.id AS peer_id,
       peer.username AS peer_username,
       peer.profile_picture AS peer_avatar,
       peer.is_online AS peer_online,
       peer.last_seen AS peer_last_seen,
       last_msg.content AS last_content,
       last_msg.message_type AS last_type,
       last_msg.created_at AS last_at,
       COALESCE(unread.cnt, 0)::int AS unread_count
     FROM conversations c
     JOIN conversation_participants me ON me.conversation_id = c.id AND me.user_id = $1
     JOIN conversation_participants cp_peer ON cp_peer.conversation_id = c.id AND cp_peer.user_id <> $1
     JOIN users peer ON peer.id = cp_peer.user_id
     LEFT JOIN LATERAL (
       SELECT content, message_type, created_at
       FROM messages m WHERE m.conversation_id = c.id
       ORDER BY created_at DESC LIMIT 1
     ) last_msg ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS cnt FROM messages m
       WHERE m.conversation_id = c.id AND m.sender_id <> $1 AND m.read_at IS NULL
     ) unread ON TRUE
     ORDER BY COALESCE(last_msg.created_at, c.created_at) DESC`,
    [req.user.id]
  );

  return res.json({ conversations: rows });
});

router.get('/:id/messages', requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!(await isConversationMember(id, req.user.id))) {
    return res.status(403).json({ error: 'Akses percakapan ditolak' });
  }

  await pool.query(
    `UPDATE messages SET read_at = NOW()
     WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
    [id, req.user.id]
  );

  const { rows } = await pool.query(
    `SELECT id, conversation_id, sender_id, message_type, content, media_name, created_at, read_at
     FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC`,
    [id]
  );

  return res.json({ messages: rows });
});

router.post('/:id/messages', requireAuth, uploadMsgMedia.single('media'), async (req, res) => {
  const { id } = req.params;
  if (!(await isConversationMember(id, req.user.id))) {
    return res.status(403).json({ error: 'Akses percakapan ditolak' });
  }

  const content = String(req.body?.content || '').trim();
  let messageType = 'text';
  let mediaPath = null;
  let mediaMime = null;
  let mediaName = null;

  if (req.file) {
    const ext = path.extname(req.file.originalname).toLowerCase();
    mediaPath = `messages/${id}/${req.user.id}-${Date.now()}${ext}`;
    mediaMime = req.file.mimetype;
    mediaName = req.file.originalname;
    if (req.file.mimetype.startsWith('image/')) messageType = 'image';
    else if (req.file.mimetype.startsWith('video/')) messageType = 'video';
    else messageType = 'file';
    await uploadPrivateMedia(mediaPath, req.file.buffer, mediaMime);
  } else if (!content) {
    return res.status(400).json({ error: 'Pesan atau media tidak boleh kosong' });
  }

  const { rows } = await pool.query(
    `INSERT INTO messages (conversation_id, sender_id, message_type, content, media_path, media_mime, media_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, conversation_id, sender_id, message_type, content, media_name, created_at, read_at`,
    [id, req.user.id, messageType, content, mediaPath, mediaMime, mediaName]
  );

  const message = rows[0];
  const peerRes = await pool.query(
    `SELECT user_id FROM conversation_participants WHERE conversation_id = $1 AND user_id <> $2`,
    [id, req.user.id]
  );

  const io = req.app.get('io');
  for (const row of peerRes.rows) {
    const notif = await pool.query(
      `INSERT INTO notifications (user_id, type, reference_id, actor_id, preview)
       VALUES ($1, 'message', $2, $3, $4)
       RETURNING *`,
      [row.user_id, message.id, req.user.id, content || `[${messageType}]`]
    );
    io.to(`user:${row.user_id}`).emit('message:new', { message, notification: notif.rows[0] });
  }
  io.to(`user:${req.user.id}`).emit('message:new', { message });

  return res.status(201).json({ message });
});

export default router;
