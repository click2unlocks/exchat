import jwt from 'jsonwebtoken';
import cookie from 'cookie';
import { pool } from './db.js';
import { isConversationMember } from './services/privacy.js';

export function initSocket(io) {
  io.use((socket, next) => {
    const rawCookie = socket.handshake.headers.cookie || '';
    const cookies = cookie.parse(rawCookie);
    const token = cookies[process.env.COOKIE_NAME || 'exchat_token'];
    if (!token) return next(new Error('Unauthorized'));
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      socket.user = { id: payload.sub, username: payload.username };
      return next();
    } catch {
      return next(new Error('Unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.user.id;
    socket.join(`user:${userId}`);

    await pool.query('UPDATE users SET is_online = TRUE WHERE id = $1', [userId]);
    io.emit('presence:update', { user_id: userId, is_online: true });

    socket.on('conversation:join', async (conversationId) => {
      if (await isConversationMember(conversationId, userId)) {
        socket.join(`conv:${conversationId}`);
      }
    });

    socket.on('message:read', async ({ conversationId }) => {
      if (!(await isConversationMember(conversationId, userId))) return;
      const now = new Date().toISOString();
      await pool.query(
        `UPDATE messages SET read_at = NOW()
         WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
        [conversationId, userId]
      );
      io.to(`conv:${conversationId}`).emit('message:read_ack', {
        conversationId,
        readerId: userId,
        readAt: now,
      });
    });

    socket.on('disconnect', async () => {
      const now = new Date().toISOString();
      await pool.query('UPDATE users SET is_online = FALSE, last_seen = NOW() WHERE id = $1', [
        userId,
      ]);
      io.emit('presence:update', { user_id: userId, is_online: false, last_seen: now });
    });
  });
}
