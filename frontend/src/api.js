import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

const MEDIA_BUCKET = import.meta.env.VITE_SUPABASE_MEDIA_BUCKET || 'exchat-media';

async function getUserId() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) throw new Error('Unauthorized');
  return data.user.id;
}

export async function apiRequest(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const isFormData = options.body instanceof FormData;
  const body = isFormData
    ? null
    : typeof options.body === 'string'
      ? JSON.parse(options.body || '{}')
      : options.body || {};

  if (path === '/auth/register' || path === '/auth/signup') {
    const { data, error } = await supabase.auth.signUp({
      email: body.email,
      password: body.password,
      options: {
        data: {
          username: body.username,
          phone: body.phone,
        },
      },
    });
    if (error) throw new Error(error.message);
    return { user: data.user, session: data.session };
  }

  if (path === '/auth/login') {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: body.email,
      password: body.password,
    });
    if (error) throw new Error(error.message);
    return { user: data.user, session: data.session };
  }

  if (path === '/auth/logout') {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(error.message);
    return { ok: true };
  }

  if (path === '/auth/me') {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw new Error(error.message);
    return { user: data.user };
  }

  if (path === '/conversations/direct' && method === 'POST') {
    const userId = await getUserId();
    const targetId = body.target_user_id;
    if (!targetId || targetId === userId) {
      throw new Error('Target pengguna tidak valid');
    }

    const { data: myConvs } = await supabase
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', userId);

    const myIds = (myConvs || []).map((r) => r.conversation_id);
    if (myIds.length) {
      const { data: shared } = await supabase
        .from('conversation_participants')
        .select('conversation_id')
        .eq('user_id', targetId)
        .in('conversation_id', myIds)
        .limit(1);

      if (shared?.[0]?.conversation_id) {
        return { conversation_id: shared[0].conversation_id };
      }
    }

    const { data: conv, error: convErr } = await supabase
      .from('conversations')
      .insert({})
      .select('id')
      .single();
    if (convErr) throw new Error(convErr.message);

    const { error: partErr } = await supabase
      .from('conversation_participants')
      .insert([
        { conversation_id: conv.id, user_id: userId },
        { conversation_id: conv.id, user_id: targetId },
      ]);
    if (partErr) throw new Error(partErr.message);

    return { conversation_id: conv.id };
  }

  if (path === '/conversations' && method === 'GET') {
    const userId = await getUserId();
    const { data: myParts, error } = await supabase
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', userId);
    if (error) throw new Error(error.message);

    const convIds = (myParts || []).map((r) => r.conversation_id);
    if (!convIds.length) return { conversations: [] };

    const [{ data: convs }, { data: parts }, { data: msgs }] = await Promise.all([
      supabase.from('conversations').select('id, created_at').in('id', convIds),
      supabase.from('conversation_participants').select('conversation_id, user_id').in('conversation_id', convIds),
      supabase
        .from('messages')
        .select('id, conversation_id, sender_id, message_type, content, created_at, read_at')
        .in('conversation_id', convIds)
        .order('created_at', { ascending: false }),
    ]);

    const peerIds = [...new Set((parts || []).map((p) => p.user_id).filter((id) => id !== userId))];
    const { data: peers } = peerIds.length
      ? await supabase
          .from('users')
          .select('id, username, profile_picture, is_online, last_seen')
          .in('id', peerIds)
      : { data: [] };

    const peerMap = new Map((peers || []).map((u) => [u.id, u]));
    const convMap = new Map((convs || []).map((c) => [c.id, c]));

    const conversations = convIds
      .map((convId) => {
        const peerPart = (parts || []).find((p) => p.conversation_id === convId && p.user_id !== userId);
        const peer = peerPart ? peerMap.get(peerPart.user_id) : null;
        const convMsgs = (msgs || []).filter((m) => m.conversation_id === convId);
        const lastMsg = convMsgs[0] || null;
        const unreadCount = convMsgs.filter((m) => m.sender_id !== userId && !m.read_at).length;

        return {
          id: convId,
          peer_id: peer?.id || null,
          peer_username: peer?.username || 'Pengguna',
          peer_avatar: peer?.profile_picture || null,
          peer_online: Boolean(peer?.is_online),
          peer_last_seen: peer?.last_seen || null,
          last_content: lastMsg?.content || null,
          last_type: lastMsg?.message_type || null,
          last_at: lastMsg?.created_at || convMap.get(convId)?.created_at || null,
          unread_count: unreadCount,
        };
      })
      .sort((a, b) => new Date(b.last_at || 0) - new Date(a.last_at || 0));

    return { conversations };
  }

  const msgMatch = path.match(/^\/conversations\/([^/]+)\/messages$/);
  if (msgMatch) {
    const convId = msgMatch[1];
    const userId = await getUserId();

    if (method === 'GET') {
      await supabase
        .from('messages')
        .update({ read_at: new Date().toISOString() })
        .eq('conversation_id', convId)
        .neq('sender_id', userId)
        .is('read_at', null);

      const { data, error } = await supabase
        .from('messages')
        .select('id, conversation_id, sender_id, message_type, content, media_path, media_name, created_at, read_at')
        .eq('conversation_id', convId)
        .order('created_at', { ascending: true });
      if (error) throw new Error(error.message);
      return { messages: data || [] };
    }

    if (method === 'POST') {
      const file = isFormData ? options.body.get('media') : null;
      const content = String(
        (isFormData ? options.body.get('content') : body.content) || ''
      ).trim();

      let messageType = 'text';
      let mediaPath = null;
      let mediaMime = null;
      let mediaName = null;

      if (file && typeof file === 'object') {
        const ext = file.name?.includes('.') ? `.${file.name.split('.').pop().toLowerCase()}` : '';
        mediaPath = `messages/${convId}/${userId}-${Date.now()}${ext}`;
        mediaMime = file.type || 'application/octet-stream';
        mediaName = file.name || 'file';

        if (mediaMime.startsWith('image/')) messageType = 'image';
        else if (mediaMime.startsWith('video/')) messageType = 'video';
        else messageType = 'file';

        const { error: upErr } = await supabase.storage
          .from(MEDIA_BUCKET)
          .upload(mediaPath, file, { contentType: mediaMime, upsert: false });
        if (upErr) throw new Error(upErr.message);
      } else if (!content) {
        throw new Error('Pesan atau media tidak boleh kosong');
      }

      const { data: message, error } = await supabase
        .from('messages')
        .insert({
          conversation_id: convId,
          sender_id: userId,
          message_type: messageType,
          content,
          media_path: mediaPath,
          media_mime: mediaMime,
          media_name: mediaName,
        })
        .select('id, conversation_id, sender_id, message_type, content, media_path, media_name, created_at, read_at')
        .single();
      if (error) throw new Error(error.message);

      const { data: peers } = await supabase
        .from('conversation_participants')
        .select('user_id')
        .eq('conversation_id', convId)
        .neq('user_id', userId);

      if (peers?.length) {
        await supabase.from('notifications').insert(
          peers.map((p) => ({
            user_id: p.user_id,
            type: 'message',
            reference_id: message.id,
            actor_id: userId,
            preview: content || `[${messageType}]`,
          }))
        );
      }

      return { message };
    }
  }

  throw new Error(`Endpoint ${path} belum dimigrasikan ke Supabase`);
}

export const mediaUrl = (type, id) => {
  if (!id) return '';
  if (String(id).startsWith('http')) return id;
  const bucket = type && type !== 'media' ? type : MEDIA_BUCKET;
  const { data } = supabase.storage.from(bucket).getPublicUrl(id);
  return data.publicUrl;
};
