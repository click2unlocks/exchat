import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';

const ENV_BUCKET = import.meta.env.VITE_SUPABASE_STORAGE_BUCKET || 'exchat-media';
const CANDIDATE_BUCKETS = [...new Set([ENV_BUCKET, 'exchat-media', 'EXCHAT-MEDIA'].filter(Boolean))];

function normalizeStoragePath(rawValue, bucketName) {
  if (!rawValue) return '';
  let clean = String(rawValue).trim();
  if (!clean) return '';

  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }

  clean = clean.replace(/^\/+/, '');
  const prefixA = `${bucketName}/`;
  const prefixB = `public/${bucketName}/`;
  const prefixC = `object/public/${bucketName}/`;
  if (clean.startsWith(prefixC)) clean = clean.slice(prefixC.length);
  if (clean.startsWith(prefixB)) clean = clean.slice(prefixB.length);
  if (clean.startsWith(prefixA)) clean = clean.slice(prefixA.length);
  return clean;
}

function buildCandidateUrls(story) {
  const direct = story?.media_url || story?.media_path;
  if (!direct) return [];

  const raw = String(direct).trim();
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    return [raw];
  }

  if (!supabase) return [];

  const urls = [];
  for (const bucket of CANDIDATE_BUCKETS) {
    const path = normalizeStoragePath(raw, bucket);
    if (!path) continue;
    const { data } = supabase.storage.from(bucket).getPublicUrl(path);
    if (data?.publicUrl && !urls.includes(data.publicUrl)) {
      urls.push(data.publicUrl);
    }
  }
  return urls;
}

function formatStoryTime(story) {
  const rawTs = story?.created_at || story?.inserted_at || story?.updated_at;
  if (!rawTs) return 'Waktu tidak tersedia';
  const d = new Date(rawTs);
  if (Number.isNaN(d.getTime())) return String(rawTs);
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function ViewerAvatar({ src, name }) {
  const [failed, setFailed] = useState(false);
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';

  const avatarUrl = useMemo(() => {
    if (!src) return '';
    const raw = String(src).trim();
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
    if (!supabase) return '';
    const bucket = CANDIDATE_BUCKETS[0];
    const path = normalizeStoragePath(raw, bucket);
    return supabase.storage.from(bucket).getPublicUrl(path).data?.publicUrl || '';
  }, [src]);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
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
  const [urlIndex, setUrlIndex] = useState(0);
  const [mediaExhausted, setMediaExhausted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [viewers, setViewers] = useState([]);
  const [showViewersSheet, setShowViewersSheet] = useState(false);

  const items = Array.isArray(group?.items) ? group.items : [];
  const story = items[index] || items[0] || null;
  const candidateUrls = useMemo(() => buildCandidateUrls(story), [story]);
  const activeMediaUrl = candidateUrls[urlIndex] || '';

  useEffect(() => {
    setIndex(0);
    setShowViewersSheet(false);
  }, [group?.user_id]);

  useEffect(() => {
    setUrlIndex(0);
    setMediaExhausted(false);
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
  const isTextOnly = story.media_type === 'text' || (!candidateUrls.length && story.caption);
  const bgClass = story.bg_class || 'bg-amber-200';

  function handleMediaError() {
    if (urlIndex + 1 < candidateUrls.length) {
      setUrlIndex((i) => i + 1);
    } else {
      setMediaExhausted(true);
    }
  }

  async function handleDeleteClick() {
    if (!onDeleteStory || deleting) return;
    setDeleting(true);
    try {
      await onDeleteStory(story);
      if (items.length <= 1) {
        onClose?.();
      } else {
        setIndex((i) => Math.max(0, Math.min(i, items.length - 2)));
      }
    } finally {
      setDeleting(false);
    }
  }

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
          {group.username} • {formatStoryTime(story)}
        </div>
        <div className="flex gap-2 shrink-0">
          {isOwner && (
            <button
              type="button"
              disabled={deleting}
              onClick={handleDeleteClick}
              className="neo-btn bg-rose-500 text-white px-3 py-1 rounded-lg text-xs font-bold disabled:opacity-60"
            >
              {deleting ? 'Menghapus...' : 'Hapus'}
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
        ) : story.media_type === 'video' && activeMediaUrl && !mediaExhausted ? (
          <video
            key={activeMediaUrl}
            src={activeMediaUrl}
            controls
            autoPlay
            playsInline
            onError={handleMediaError}
            className="max-h-[60vh] w-full max-w-md rounded-xl neo-card object-contain bg-black"
          />
        ) : activeMediaUrl && !mediaExhausted ? (
          <img
            key={activeMediaUrl}
            src={activeMediaUrl}
            alt="story"
            onError={handleMediaError}
            className="max-h-[60vh] max-w-full rounded-xl neo-card object-contain"
          />
        ) : (
          <div className="bg-neutral-900 border border-white/20 rounded-xl px-4 py-3 text-xs text-neutral-300 text-center space-y-1 max-w-sm">
            <div className="font-bold">Media story tidak dapat dimuat</div>
            {activeMediaUrl && (
              <a
                href={activeMediaUrl}
                target="_blank"
                rel="noreferrer"
                className="underline text-emerald-300 block break-all"
              >
                Buka URL media
              </a>
            )}
            {story.media_path && (
              <div className="text-[10px] opacity-70 break-all">{story.media_path}</div>
            )}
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
                    <span className="text-neutral-400 shrink-0">{formatStoryTime({ created_at: v.viewed_at })}</span>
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
