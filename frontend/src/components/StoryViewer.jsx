import { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';

const MEDIA_BUCKET = import.meta.env.VITE_SUPABASE_STORAGE_BUCKET || 'exchat-media';

function resolveMediaUrl(pathOrUrl) {
  if (!pathOrUrl) return '';
  const raw = String(pathOrUrl).trim();
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (!supabase) return '';
  const { data } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(raw.replace(/^\/+/, ''));
  return data?.publicUrl || '';
}

function formatTime(ts) {
  if (!ts) return 'Baru saja';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'Baru saja';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function ViewerAvatar({ src, name }) {
  const [failed, setFailed] = useState(false);
  const url = resolveMediaUrl(src);
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (url && !failed) {
    return (
      <img
        src={url}
        alt={name || 'Viewer'}
        onError={() => setFailed(true)}
        className="w-9 h-9 rounded-full object-cover border border-white/30 shrink-0 bg-amber-200"
      />
    );
  }

  return (
    <div className="w-9 h-9 rounded-full border border-white/30 bg-amber-300 text-neutral-900 flex items-center justify-center font-black text-xs leading-none shrink-0">
      {initial}
    </div>
  );
}

export default function StoryViewer({ group, currentUser, onClose, onDeleteStory }) {
  const [index, setIndex] = useState(0);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [viewers, setViewers] = useState([]);
  const [showViewersSheet, setShowViewersSheet] = useState(false);

  const items = Array.isArray(group?.items) ? group.items : [];
  const story = items[index] || items[0] || null;

  useEffect(() => {
    setIndex(0);
    setShowViewersSheet(false);
  }, [group?.user_id]);

  useEffect(() => {
    setMediaFailed(false);
    setShowViewersSheet(false);
  }, [story?.id]);

  useEffect(() => {
    if (!story || !supabase || !currentUser) return;
    let active = true;

    async function loadViewers() {
      const { data: rows } = await supabase
        .from('story_views')
        .select('viewer_id, viewed_at')
        .eq('story_id', story.id)
        .order('viewed_at', { ascending: false });

      const list = rows || [];
      const ids = [...new Set(list.map((r) => r.viewer_id))];
      if (!ids.length) {
        if (active) setViewers([]);
        return;
      }

      const { data: users } = await supabase
        .from('users')
        .select('id, username, profile_picture')
        .in('id', ids);

      const userMap = new Map((users || []).map((u) => [u.id, u]));
      if (active) {
        setViewers(
          list.map((r) => {
            const u = userMap.get(r.viewer_id);
            return {
              viewer_id: r.viewer_id,
              username: u?.username || 'Pengguna',
              profile_picture: u?.profile_picture || null,
              viewed_at: r.viewed_at,
            };
          })
        );
      }
    }

    async function run() {
      if (story.user_id !== currentUser.id) {
        await supabase
          .from('story_views')
          .upsert(
            {
              story_id: story.id,
              viewer_id: currentUser.id,
              viewed_at: new Date().toISOString(),
            },
            { onConflict: 'story_id,viewer_id' }
          )
          .catch(() => {});
      }

      await loadViewers().catch(() => {});
    }

    run();

    const channel = supabase
      .channel(`story-views-${story.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'story_views',
          filter: `story_id=eq.${story.id}`,
        },
        () => {
          loadViewers().catch(() => {});
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [story?.id, story?.user_id, currentUser?.id]);

  if (!story) return null;

  const isOwner = story.user_id === currentUser?.id;
  const mediaUrl = resolveMediaUrl(story.media_url || story.media_path);
  const isTextOnly = story.media_type === 'text' || (!mediaUrl && story.caption);
  const bgClass = story.bg_class || 'bg-amber-200';

  return (
    <div className="fixed inset-0 z-50 bg-neutral-950 text-white flex flex-col p-4">
      <div className="flex gap-1.5 mb-3">
        {items.map((item, i) => (
          <div key={item.id} className="h-1 flex-1 rounded bg-white/30 overflow-hidden">
            <div className={`h-full bg-emerald-400 ${i <= index ? 'w-full' : 'w-0'}`} />
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="bg-amber-200 text-neutral-900 neo-card px-3 py-1 rounded-lg text-sm font-bold truncate">
          {group.username} • {formatTime(story.created_at)}
        </div>
        <div className="flex gap-2 shrink-0">
          {isOwner && (
            <button
              type="button"
              onClick={() => onDeleteStory(story.id)}
              className="neo-btn bg-rose-500 text-white px-3 py-1 rounded-lg text-xs font-bold"
            >
              Hapus
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="neo-btn bg-white text-neutral-900 px-3 py-1 rounded-lg text-xs font-bold"
          >
            Tutup
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-4 min-h-0">
        {isTextOnly ? (
          <div
            className={`w-full max-w-md min-h-[42vh] ${bgClass} text-neutral-900 neo-card rounded-2xl p-6 flex items-center justify-center text-center`}
          >
            <p className="text-2xl font-black break-words whitespace-pre-wrap">
              {story.caption}
            </p>
          </div>
        ) : story.media_type === 'video' && mediaUrl && !mediaFailed ? (
          <video
            src={mediaUrl}
            controls
            autoPlay
            playsInline
            onError={() => setMediaFailed(true)}
            className="max-h-[60vh] w-full max-w-md rounded-xl neo-card object-contain bg-black"
          />
        ) : mediaUrl && !mediaFailed ? (
          <img
            src={mediaUrl}
            alt="story"
            onError={() => setMediaFailed(true)}
            className="max-h-[60vh] max-w-full rounded-xl neo-card object-contain"
          />
        ) : (
          <div className="bg-neutral-900 border border-white/20 rounded-xl px-4 py-3 text-sm text-neutral-300">
            Media story tidak dapat dimuat
          </div>
        )}

        {!isTextOnly && story.caption && (
          <div className="bg-amber-100 text-neutral-900 neo-card px-4 py-2 rounded-xl font-semibold max-w-md text-center">
            {story.caption}
          </div>
        )}
      </div>

      {isOwner && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowViewersSheet((v) => !v)}
            className="w-full bg-neutral-900 border border-white/25 rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs font-bold"
          >
            <span>👁 Dilihat oleh {viewers.length} orang</span>
            <span className="text-emerald-300">{showViewersSheet ? 'Sembunyikan' : 'Lihat daftar'}</span>
          </button>

          {showViewersSheet && (
            <div className="mt-2 bg-neutral-900 border border-white/20 rounded-xl p-3 max-h-48 overflow-y-auto space-y-2">
              {viewers.length === 0 ? (
                <div className="text-xs text-neutral-400">Belum ada yang melihat story ini.</div>
              ) : (
                viewers.map((v) => (
                  <div key={v.viewer_id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <ViewerAvatar src={v.profile_picture} name={v.username} />
                      <span className="font-bold truncate">@{v.username}</span>
                    </div>
                    <span className="text-neutral-400 shrink-0">{formatTime(v.viewed_at)}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex justify-between mt-4">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          className="neo-btn bg-white text-neutral-900 px-4 py-2 rounded-lg font-bold disabled:opacity-40"
        >
          Sebelumnya
        </button>
        <button
          type="button"
          disabled={index >= items.length - 1}
          onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
          className="neo-btn bg-emerald-400 text-neutral-900 px-4 py-2 rounded-lg font-bold disabled:opacity-40"
        >
          Berikutnya
        </button>
      </div>
    </div>
  );
}
