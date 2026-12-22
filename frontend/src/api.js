import { supabase } from './lib/supabase';

const listeners = new Map();
let globalChannel = null;
const convChannels = new Map();
let currentUserId = null;

function emitLocal(event, payload) {
  const handlers = listeners.get(event) || [];
  handlers.forEach((cb) => cb(payload));
}

export const socket = {
  connected: false,

  async connect() {
    if (globalChannel) return;

    const { data: { user } } = await supabase.auth.getUser();
    currentUserId = user?.id || null;
    if (!currentUserId) return;

    await supabase
      .from('users')
      .update({ is_online: true })
      .eq('id', currentUserId);

    globalChannel = supabase.channel('exchat-global', {
      config: { presence: { key: currentUserId } },
    });

    globalChannel
      .on('presence', { event: 'join' }, ({ key }) => {
        emitLocal('presence:update', { user_id: key, is_online: true });
      })
      .on('presence', { event: 'leave' }, ({ key }) => {
        emitLocal('presence:update', {
          user_id: key,
          is_online: false,
          last_seen: new Date().toISOString(),
        });
      })
      .on('broadcast', { event: '*' }, ({ event, payload }) => {
        emitLocal(event, payload);
      })
      .subscribe(async (status) => {
        this.connected = status === 'SUBSCRIBED';
        if (this.connected) {
          await globalChannel.track({
            user_id: currentUserId,
            online_at: new Date().toISOString(),
          });
          emitLocal('connect');
        }
      });
  },

  async disconnect() {
    if (currentUserId) {
      await supabase
        .from('users')
        .update({ is_online: false, last_seen: new Date().toISOString() })
        .eq('id', currentUserId);
    }

    convChannels.forEach((ch) => supabase.removeChannel(ch));
    convChannels.clear();

    if (globalChannel) {
      supabase.removeChannel(globalChannel);
      globalChannel = null;
    }

    this.connected = false;
  },

  on(event, callback) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(callback);
  },

  off(event, callback) {
    if (!listeners.has(event)) return;
    if (!callback) {
      listeners.delete(event);
      return;
    }
    listeners.set(
      event,
      listeners.get(event).filter((cb) => cb !== callback)
    );
  },

  async emit(event, payload) {
    if (event === 'conversation:join') {
      const conversationId = payload;
      if (!conversationId || convChannels.has(conversationId)) return;

      const ch = supabase.channel(`conv:${conversationId}`);
      ch.on('broadcast', { event: '*' }, ({ event: ev, payload: data }) => {
        emitLocal(ev, data);
      })
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `conversation_id=eq.${conversationId}`,
          },
          (p) => emitLocal('message:new', p.new)
        )
        .subscribe();

      convChannels.set(conversationId, ch);
      return;
    }

    if (event === 'message:read') {
      const { conversationId } = payload || {};
      if (!conversationId || !currentUserId) return;

      const now = new Date().toISOString();
      await supabase
        .from('messages')
        .update({ read_at: now })
        .eq('conversation_id', conversationId)
        .neq('sender_id', currentUserId)
        .is('read_at', null);

      const ch = convChannels.get(conversationId) || globalChannel;
      if (ch) {
        ch.send({
          type: 'broadcast',
          event: 'message:read_ack',
          payload: { conversationId, readerId: currentUserId, readAt: now },
        });
      }
      return;
    }

    if (globalChannel) {
      globalChannel.send({ type: 'broadcast', event, payload });
    }
  },
};
