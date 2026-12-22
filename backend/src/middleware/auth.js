import jwt from 'jsonwebtoken';

export function requireAuth(req, res, next) {
  const cookieName = process.env.COOKIE_NAME || 'exchat_token';
  const token =
    req.cookies?.[cookieName] ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : null);

  if (!token) {
    return res.status(401).json({ error: 'Autentikasi diperlukan' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { id: payload.sub, username: payload.username };
    return next();
  } catch {
    return res.status(401).json({ error: 'Sesi tidak valid atau kedaluwarsa' });
  }
}
