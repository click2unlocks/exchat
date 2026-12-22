import { mediaUrl } from '../api';

export default function StoryBar({ currentUser, stories, onOpenUpload, onOpenStory }) {
  const grouped = stories.reduce((acc, s) => {
    if (!acc[s.user_id]) {
      acc[s.user_id] = {
        user_id: s.user_id,
        username: s.username,
        profile_picture: s.profile_picture,
        items: [],
      };
    }
    acc[s.user_id].items.push(s);
    return acc;
  }, {});

  const list = Object.values(grouped);

  return (
    <div className="flex items-center gap-3 overflow-x-auto pb-2">
      <button onClick={onOpenUpload} className="flex flex-col items-center shrink-0 gap-1">
        <div className="w-14 h-14 rounded-full border-2 border-dashed border-neutral-900 bg-white flex items-center justify-center font-bold text-xl">
          +
        </div>
        <span className="text-[11px] font-semibold">Story ku</span>
      </button>

      {list.map((group) => {
        const hasUnseen = group.items.some((i) => !i.viewed_by_me && i.user_id !== currentUser.id);
        return (
          <button
            key={group.user_id}
            onClick={() => onOpenStory(group)}
            className="flex flex-col items-center shrink-0 gap-1"
          >
            <div
              className={`w-14 h-14 rounded-full p-0.5 border-2 border-neutral-900 ${
                hasUnseen ? 'bg-emerald-400' : 'bg-neutral-300'
              }`}
            >
              <div className="w-full h-full rounded-full bg-neutral-900 text-white flex items-center justify-center font-bold uppercase overflow-hidden">
                {group.profile_picture ? (
                  <img
                    src={mediaUrl('avatars', group.user_id)}
                    alt={group.username}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  group.username[0]
                )}
              </div>
            </div>
            <span className="text-[11px] font-medium max-w-[64px] truncate">{group.username}</span>
          </button>
        );
      })}
    </div>
  );
}
