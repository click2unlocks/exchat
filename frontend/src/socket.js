import { supabase } from './supabaseClient';

const listeners = new Map();
let channel = null;

function emitLocal(event, payload) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of set) fn(payload);
}

export const socket = {
  connect() {
    if (!supabase || channel) return;
    channel = supabase
      .channel('exchat-realtime')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => emitLocal('message:new', { message: payload.new })
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages' },
        (payload) => {
          if (payload.new?.read_at) {
            emitLocal('message:read_ack', {
              conversationId: payload.new.conversation_id,
              readAt: payload.new.read_at,
            });
          }
        }
      )
      .subscribe();
  },
  disconnect() {
    if (channel && supabase) {
      supabase.removeChannel(channel);
      channel = null;
    }
    return Promise.resolve();
  },
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
  },
  off(event, fn) {
    listeners.get(event)?.delete(fn);
  },
  emit() {},
};
