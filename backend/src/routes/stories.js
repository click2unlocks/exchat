import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { hasCommunicationHistory } from '../services/privacy.js';
import { deletePrivateMedia, uploadPrivateMedia } from '../services/supabaseStorage.js';

const router = Router();
const uploadStory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: (Number(process.env.MAX_MEDIA_MB) || 25) * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
      return cb(null, true);
    }
    return cb(new Error('Story hanya mendukung foto atau video'));
  },
});

router.post('/', requireAuth, uploadStory.single('media'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Media story wajib diunggah' });

  const mediaType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
  const caption = String(req.body?.caption || '').slice(0, 240);
  const ext = path.extname(req.file.originalname).toLowerCase() || (mediaType === 'video' ? '.mp4' : '.jpg');
  const mediaPath = `stories/${req.user.id}-${Date.now()}${ext}`;

  await uploadPrivateMedia(mediaPath, req.file.buffer, req.file.mimetype);

  const { rows } = await pool.query(
    `INSERT INTO stories (user_id, media_path, media_type, caption)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, media_type, caption, created_at, expires_at`,
    [req.user.id, mediaPath, mediaType, caption]
  );

  const story = rows[0];

  const peers = await pool.query(
    `SELECT DISTINCT cp2.user_id AS peer_id
     FROM messages m
     JOIN conversation_participants cp1 ON cp1.conversation_id = m.conversation_id AND cp1.user_id = $1
     JOIN conversation_participants cp2 ON cp2.conversation_id = m.conversation_id AND cp2.user_id <> $1`,
    [req.user.id]
  );

  const io = req.app.get('io');
  for (const p of peers.rows) {
    const notif = await pool.query(
      `INSERT INTO notifications (user_id, type, reference_id, actor_id, preview)
       VALUES ($1, 'story', $2, $3, $4)
       RETURNING *`,
      [p.peer_id, story.id, req.user.id, caption || 'Mengunggah story baru']
    );
    io.to(`user:${p.peer_id}`).emit('story:new', { story, notification: notif.rows[0] });
  }

  return res.status(201).json({ story });
});

router.get('/feed', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `WITH eligible_peers AS (
       SELECT DISTINCT cp2.user_id AS peer_id
       FROM messages m
       JOIN conversation_participants cp1 ON cp1.conversation_id = m.conversation_id AND cp1.user_id = $1
       JOIN conversation_participants cp2 ON cp2.conversation_id = m.conversation_id AND cp2.user_id <> $1
       UNION
       SELECT $1::uuid
     )
     SELECT
       s.id,
       s.user_id,
       u.username,
       u.profile_picture,
       s.media_type,
       s.caption,
       s.created_at,
       s.expires_at,
       EXISTS(SELECT 1 FROM story_views sv WHERE sv.story_id = s.id AND sv.viewer_id = $1) AS viewed_by_me,
       CASE WHEN s.user_id = $1 THEN (
         SELECT COALESCE(json_agg(json_build_object(
           'viewer_id', vu.id,
           'username', vu.username,
           'profile_picture', vu.profile_picture,
           'viewed_at', sv.viewed_at
         ) ORDER BY sv.viewed_at DESC), '[]'::json)
         FROM story_views sv
         JOIN users vu ON vu.id = sv.viewer_id
         WHERE sv.story_id = s.id
       ) ELSE NULL END AS viewers
     FROM stories s
     JOIN users u ON u.id = s.user_id
     WHERE s.user_id IN (SELECT peer_id FROM eligible_peers)
       AND s.expires_at > NOW()
     ORDER BY (s.user_id = $1) DESC, s.created_at DESC`,
    [req.user.id]
  );

  return res.json({ stories: rows });
});

router.post('/:id/view', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `SELECT id, user_id, expires_at FROM stories WHERE id = $1`,
    [id]
  );
  const story = rows[0];
  if (!story || new Date(story.expires_at) <= new Date()) {
    return res.status(404).json({ error: 'Story tidak ditemukan atau kedaluwarsa' });
  }

  const allowed = await hasCommunicationHistory(req.user.id, story.user_id);
  if (!allowed) {
    return res.status(403).json({ error: 'Tidak memiliki riwayat komunikasi untuk melihat story ini' });
  }

  if (story.user_id !== req.user.id) {
    await pool.query(
      `INSERT INTO story_views (story_id, viewer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [id, req.user.id]
    );
  }

  return res.json({ ok: true });
});

router.delete('/:id', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `DELETE FROM stories WHERE id = $1 AND user_id = $2 RETURNING media_path`,
    [req.params.id, req.user.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Story tidak ditemukan atau bukan milik Anda' });

  await deletePrivateMedia(rows[0].media_path);
  return res.json({ ok: true });
});

export default router;
