import { pool } from '../db.js';

export async function hasCommunicationHistory(userA, userB) {
  if (userA === userB) return true;

  const { rows } = await pool.query(
    `SELECT 1
     FROM messages m
     JOIN conversation_participants cp1
       ON cp1.conversation_id = m.conversation_id AND cp1.user_id = $1
     JOIN conversation_participants cp2
       ON cp2.conversation_id = m.conversation_id AND cp2.user_id = $2
     LIMIT 1`,
    [userA, userB]
  );

  return rows.length > 0;
}

export async function isConversationMember(conversationId, userId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM conversation_participants
     WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, userId]
  );
  return rows.length > 0;
}
