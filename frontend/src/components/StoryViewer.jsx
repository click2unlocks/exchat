import { useEffect, useState } from 'react';
import { apiRequest, mediaUrl } from '../api';

export default function StoryViewer({ group, currentUser, onClose, onDeleteStory }) {
  const [index, setIndex] = useState(0);
  const story = group.items[index];

  useEffect(() => {
    if (!story) return;
    apiRequest(`/stories/${story.id}/view`, { method: 'POST' }).catch(() => {});
  }, [story?.id]);

  if (!story) return null;

  const isOwner = story.user_id === currentUser.id;

  return (
    <div className="fixed inset-0 z-50 bg-neutral-950 text-white flex flex-col p-4">
      <div className="flex gap-1.5 mb-3">
        {group.items.map((item, i) => (
          <div key={item.id} className="h-1 flex-1 rounded bg-white/30 overflow-hidden">
            <div className={`h-full bg-emerald-400 ${i <= index ? 'w-full' : 'w-0'}`} />
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between mb-4">
        <div className="bg-amber-200 text-neutral-900 neo-card px-3 py-1 rounded-lg text-sm font-bold">
          {group.username} • {new Date(story.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
        <div className="flex gap-2">
          {isOwner && (
            <button onClick={() => onDeleteStory(story.id)} className="neo-btn bg-rose-500 text-white px-3 py-1 rounded-lg text-xs font-bold">
              Hapus
            </button>
          )}
          <button onClick={onClose} className="neo-btn bg-white text-neutral-900 px-3 py-1 rounded-lg text-xs font-bold">
            Tutup
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-4">
        {story.media_type === 'video' ? (
          <video src={mediaUrl('stories', story.id)} controls autoPlay className="max-h-[70vh] rounded-xl neo-card" />
        ) : (
          <img src={mediaUrl('stories', story.id)} alt="story" className="max-h-[70vh] rounded-xl neo-card object-contain" />
        )}
        {story.caption && (
          <div className="bg-amber-100 text-neutral-900 neo-card px-4 py-2 rounded-xl font-semibold">
            {story.caption}
          </div>
        )}
      </div>

      {isOwner && Array.isArray(story.viewers) && (
        <div className="mt-3 bg-neutral-900 border border-white/20 rounded-xl p-3 text-xs">
          <div className="font-bold mb-1">Dilihat oleh ({story.viewers.length}):</div>
          <div className="flex flex-wrap gap-2">
            {story.viewers.map((v) => (
              <span key={v.viewer_id} className="px-2 py-0.5 rounded bg-white/10">
                {v.username}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-between mt-4">
        <button
          disabled={index === 0}
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          className="neo-btn bg-white text-neutral-900 px-4 py-2 rounded-lg font-bold disabled:opacity-40"
        >
          Sebelumnya
        </button>
        <button
          disabled={index >= group.items.length - 1}
          onClick={() => setIndex((i) => Math.min(group.items.length - 1, i + 1))}
          className="neo-btn bg-emerald-400 text-neutral-900 px-4 py-2 rounded-lg font-bold disabled:opacity-40"
        >
          Berikutnya
        </button>
      </div>
    </div>
  );
}
