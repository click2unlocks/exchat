import { Router } from 'express';
import bcrypt from 'bcrypt';
import multer from 'multer';
import path from 'path';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadPrivateMedia } from '../services/supabaseStorage.js';

const router = Router();
const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error('Format foto profil harus JPG, PNG, atau WEBP'));
  },
});

router.get('/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) return res.json({ users: [] });

  const { rows } = await pool.query(
    `SELECT id, username, bio, profile_picture, is_online, last_seen
     FROM users
     WHERE username ILIKE $1 AND id <> $2
     ORDER BY username ASC
     LIMIT 20`,
    [`%${q}%`, req.user.id]
  );
  return res.json({ users: rows });
});

router.patch('/profile', requireAuth, async (req, res) => {
  const { username, bio, current_password, new_password } = req.body || {};
  const updates = [];
  const params = [];

  if (username) {
    const clean = String(username).trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
      return res.status(400).json({ error: 'Username tidak valid' });
    }
    params.push(clean);
    updates.push(`username = $${params.length}`);
  }

  if (typeof bio === 'string') {
    params.push(bio.slice(0, 160));
    updates.push(`bio = $${params.length}`);
  }

  if (new_password) {
    if (!current_password || String(new_password).length < 8) {
      return res.status(400).json({ error: 'Password baru minimal 8 karakter' });
    }
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0]?.password_hash) {
      return res.status(400).json({ error: 'Akun Google belum memiliki password lokal' });
    }
    const valid = await bcrypt.compare(current_password, rows[0].password_hash);
    if (!valid) return res.status(401).json({ error: 'Password saat ini salah' });
    const hash = await bcrypt.hash(new_password, 12);
    params.push(hash);
    updates.push(`password_hash = $${params.length}`);
  }

  if (!updates.length) return res.status(400).json({ error: 'Tidak ada perubahan' });

  params.push(req.user.id);
  try {
    const { rows } = await pool.query(
      `UPDATE users SET ${updates.join(', ')}
       WHERE id = $${params.length}
       RETURNING id, username, phone_number, bio, profile_picture, is_online, last_seen`,
      params
    );
    return res.json({ user: rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Username sudah dipakai' });
    return res.status(500).json({ error: 'Gagal memperbarui profil' });
  }
});

router.post('/profile/avatar', requireAuth, uploadAvatar.single('avatar'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File foto wajib diunggah' });
  const ext = path.extname(req.file.originalname).toLowerCase() || '.jpg';
  const objectPath = `avatars/${req.user.id}-${Date.now()}${ext}`;

  try {
    await uploadPrivateMedia(objectPath, req.file.buffer, req.file.mimetype);
    const { rows } = await pool.query(
      `UPDATE users SET profile_picture = $1 WHERE id = $2
       RETURNING id, username, phone_number, bio, profile_picture`,
      [objectPath, req.user.id]
    );
    return res.json({ user: rows[0] });
  } catch {
    return res.status(500).json({ error: 'Gagal mengunggah foto profil ke Supabase Storage' });
  }
});

export default router;
