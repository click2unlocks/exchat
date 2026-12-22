import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../services/supabaseStorage.js';

const router = Router();
const COOKIE_NAME = process.env.COOKIE_NAME || 'exchat_token';

function setAuthCookie(res, user, rememberMe) {
  const isProd = process.env.NODE_ENV === 'production';
  const maxAge = rememberMe ? 1000 * 60 * 60 * 24 * 30 : 1000 * 60 * 60 * 24;
  const token = jwt.sign(
    { sub: user.id, username: user.username },
    process.env.JWT_SECRET,
    { expiresIn: rememberMe ? '30d' : '24h' }
  );

  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    // Cross-site cookie untuk frontend Vercel + backend domain terpisah
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    maxAge,
    path: '/',
  });
}

router.post('/register', async (req, res) => {
  const { username, phone_number, password, confirm_password } = req.body || {};

  const cleanUsername = String(username || '').trim().toLowerCase();
  const cleanPhone = String(phone_number || '').replace(/\s+/g, '');

  if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
    return res.status(400).json({ error: 'Username 3-24 karakter (huruf kecil, angka, _)' });
  }
  if (!/^\+?[0-9]{8,16}$/.test(cleanPhone)) {
    return res.status(400).json({ error: 'Format nomor telepon tidak valid' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password minimal 8 karakter' });
  }
  if (password !== confirm_password) {
    return res.status(400).json({ error: 'Konfirmasi password tidak cocok' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      `INSERT INTO users (username, phone_number, password_hash, auth_provider)
       VALUES ($1, $2, $3, 'local')
       RETURNING id, username, phone_number, bio, profile_picture, created_at`,
      [cleanUsername, cleanPhone, passwordHash]
    );

    const user = rows[0];
    setAuthCookie(res, user, true);
    return res.status(201).json({ user });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Username atau nomor telepon sudah terdaftar' });
    }
    return res.status(500).json({ error: 'Gagal mendaftarkan akun' });
  }
});

router.post('/login', async (req, res) => {
  const { identifier, password, remember_me } = req.body || {};
  const cleanId = String(identifier || '').trim().toLowerCase();

  if (!cleanId || !password) {
    return res.status(400).json({ error: 'Username/nomor telepon dan password wajib diisi' });
  }

  const { rows } = await pool.query(
    `SELECT id, username, phone_number, password_hash, bio, profile_picture, created_at
     FROM users
     WHERE username = $1 OR phone_number = $1
     LIMIT 1`,
    [cleanId]
  );

  const user = rows[0];
  if (!user || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Kredensial login tidak valid' });
  }

  await pool.query('UPDATE users SET is_online = TRUE, last_seen = NOW() WHERE id = $1', [user.id]);
  setAuthCookie(res, user, Boolean(remember_me));

  const { password_hash, ...safeUser } = user;
  return res.json({ user: safeUser });
});

// Login / sinkronisasi akun menggunakan Supabase Google OAuth access_token
router.post('/supabase-google', async (req, res) => {
  const accessToken = String(req.body?.access_token || '').trim();
  if (!accessToken) {
    return res.status(400).json({ error: 'access_token Supabase wajib dikirim' });
  }
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase Admin belum dikonfigurasi di server' });
  }

  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) {
    return res.status(401).json({ error: 'Token Google Supabase tidak valid' });
  }

  const supaUser = data.user;
  const email = (supaUser.email || '').toLowerCase();
  const googleSub = supaUser.id;

  let existing = await pool.query(
    `SELECT id, username, phone_number, bio, profile_picture, created_at
     FROM users WHERE google_sub = $1 OR ($2 <> '' AND email = $2) LIMIT 1`,
    [googleSub, email]
  );

  let user = existing.rows[0];
  if (!user) {
    const baseName = (email.split('@')[0] || 'user').replace(/[^a-z0-9_]/g, '').slice(0, 16) || 'user';
    const candidate = `${baseName}_${crypto.randomBytes(2).toString('hex')}`;
    const inserted = await pool.query(
      `INSERT INTO users (auth_provider, google_sub, email, username, is_online, last_seen)
       VALUES ('google', $1, $2, $3, TRUE, NOW())
       RETURNING id, username, phone_number, bio, profile_picture, created_at`,
      [googleSub, email || null, candidate]
    );
    user = inserted.rows[0];
  } else {
    await pool.query(
      `UPDATE users SET google_sub = COALESCE(google_sub, $1), is_online = TRUE, last_seen = NOW() WHERE id = $2`,
      [googleSub, user.id]
    );
  }

  setAuthCookie(res, user, true);
  return res.json({ user });
});

router.post('/logout', requireAuth, async (req, res) => {
  await pool.query('UPDATE users SET is_online = FALSE, last_seen = NOW() WHERE id = $1', [
    req.user.id,
  ]);
  res.clearCookie(COOKIE_NAME, { path: '/' });
  return res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, username, phone_number, email, bio, profile_picture, is_online, last_seen, created_at
     FROM users WHERE id = $1`,
    [req.user.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  return res.json({ user: rows[0] });
});

export default router;
