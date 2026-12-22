import { useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import { socket } from './socket';
import StoryBar from './components/StoryBar';
import StoryViewer from './components/StoryViewer';

const EMOJIS = ['😀', '😂', '🔥', '❤️', '👍', '🙏', '✨', '😎'];
const ENV_BUCKET = import.meta.env.VITE_SUPABASE_STORAGE_BUCKET || 'exchat-media';
const CANDIDATE_BUCKETS = [...new Set([ENV_BUCKET, 'exchat-media', 'EXCHAT-MEDIA'].filter(Boolean))];
const MEDIA_BUCKET = CANDIDATE_BUCKETS[0] || 'exchat-media';

function mapAuthUser(authUser, profile = null) {
  if (!authUser) return null;
  const meta = authUser.user_metadata || {};
  const fallbackUsername =
    profile?.username ||
    meta.username ||
    authUser.email?.split('@')[0] ||
    `user_${authUser.id.slice(0, 6)}`;

  return {
    id: authUser.id,
    email: authUser.email || '',
    username: fallbackUsername,
    phone_number: profile?.phone_number || meta.phone_number || '',
    bio: profile?.bio || '',
    profile_picture: profile?.profile_picture || meta.avatar_url || null,
  };
}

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

function getStorageUrl(path) {
  if (!path) return '';
  const raw = String(path).trim();
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (!supabase) return '';

  for (const bucket of CANDIDATE_BUCKETS) {
    const cleanPath = normalizeStoragePath(raw, bucket);
    if (!cleanPath) continue;
    const { data } = supabase.storage.from(bucket).getPublicUrl(cleanPath);
    if (data?.publicUrl) return data.publicUrl;
  }
  return '';
}

function AvatarCircle({ src, name, size = 'w-10 h-10', textSize = 'text-xs' }) {
  const [imgFailed, setImgFailed] = useState(false);
  const url = getStorageUrl(src);
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  if (url && !imgFailed) {
    return (
      <img
        src={url}
        alt={name || 'Avatar'}
        onError={() => setImgFailed(true)}
        className={`${size} rounded-full object-cover border-2 border-neutral-900 shrink-0 bg-amber-200 overflow-hidden`}
      />
    );
  }
  return (
    <div
      className={`${size} rounded-full border-2 border-neutral-900 bg-amber-300 flex items-center justify-center font-black leading-none overflow-hidden ${textSize} shrink-0`}
    >
      {initial}
    </div>
  );
}

function MediaMessage({ msg, url }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);

  if (!url || failed) {
    return (
      <div className="text-xs italic text-neutral-700 bg-white/70 border border-neutral-900 rounded-lg px-2.5 py-1.5 mb-1">
        {msg.media_name || 'Media tidak dapat dimuat'}
      </div>
    );
  }

  if (msg.message_type === 'image') {
    return (
      <img
        src={url}
        alt={msg.media_name || 'img'}
        onError={() => setFailed(true)}
        className="rounded-lg max-h-64 w-auto object-cover mb-1 border border-neutral-900"
      />
    );
  }

  if (msg.message_type === 'video') {
    return (
      <video
        src={url}
        controls
        onError={() => setFailed(true)}
        className="rounded-lg max-h-64 w-full mb-1 border border-neutral-900"
      />
    );
  }

  return (
    <a href={url} download={msg.media_name} className="underline font-bold block mb-1">
      {msg.media_name || 'Unduh file'}
    </a>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [tab, setTab] = useState('chat');
  const [mobilePane, setMobilePane] = useState('list');
  const [authMode, setAuthMode] = useState('login');
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [toast, setToast] = useState('');

  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hiddenMessageIds, setHiddenMessageIds] = useState([]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [showEmoji, setShowEmoji] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [myContactIds, setMyContactIds] = useState([]);
  const [mutualContactIds, setMutualContactIds] = useState([]);
  const [contacts, setContacts] = useState([]);

  const [stories, setStories] = useState([]);
  const [activeStoryGroup, setActiveStoryGroup] = useState(null);
  const [storyReply, setStoryReply] = useState('');
  const [storyFile, setStoryFile] = useState(null);
  const [storyCaption, setStoryCaption] = useState('');
  const [storyBg, setStoryBg] = useState('bg-amber-200');
  const [showStoryModal, setShowStoryModal] = useState(false);

  const [notifications, setNotifications] = useState([]);
  const [profileForm, setProfileForm] = useState({
    username: '',
    bio: '',
    new_password: '',
  });
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  async function ensureProfile(authUser) {
    if (!supabase || !authUser) return null;
    const meta = authUser.user_metadata || {};
    const defaultUsername =
      meta.username ||
      authUser.email?.split('@')[0]?.replace(/[^a-z0-9_]/gi, '').toLowerCase() ||
      `user_${authUser.id.slice(0, 6)}`;

    const { data: existing } = await supabase
      .from('users')
      .select('id, username, phone_number, bio, profile_picture')
      .eq('id', authUser.id)
      .maybeSingle();

    if (existing) return existing;

    const { data: created } = await supabase
      .from('users')
      .upsert(
        {
          id: authUser.id,
          username: defaultUsername,
          phone_number: meta.phone_number || null,
          bio: '',
          is_online: true,
        },
        { onConflict: 'id' }
      )
      .select('id, username, phone_number, bio, profile_picture')
      .maybeSingle();

    return created || null;
  }

  async function fetchContactState(currentUserId = user?.id) {
    if (!supabase || !currentUserId) return { mine: [], mutual: [], list: [] };

    const [{ data: iSaved }, { data: savedMe }] = await Promise.all([
      supabase.from('contacts').select('contact_user_id').eq('user_id', currentUserId),
      supabase.from('contacts').select('user_id').eq('contact_user_id', currentUserId),
    ]);

    const mine = (iSaved || []).map((r) => r.contact_user_id);
    const whoSavedMe = new Set((savedMe || []).map((r) => r.user_id));
    const mutual = mine.filter((id) => whoSavedMe.has(id));

    let list = [];
    if (mine.length) {
      const { data: users } = await supabase
        .from('users')
        .select('id, username, phone_number, bio, profile_picture')
        .in('id', mine);
      list = (users || []).map((u) => ({
        ...u,
        isMutual: whoSavedMe.has(u.id),
      }));
    }

    setMyContactIds(mine);
    setMutualContactIds(mutual);
    setContacts(list);
    return { mine, mutual, list };
  }

  async function fetchConversations(currentUserId = user?.id) {
    if (!supabase || !currentUserId) return [];
    const { data: myParts, error: partErr } = await supabase
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', currentUserId);
    if (partErr) throw partErr;

    const convIds = (myParts || []).map((r) => r.conversation_id);
    if (!convIds.length) return [];

    const [{ data: convs }, { data: parts }, { data: msgs }, { data: hiddenConvs }] =
      await Promise.all([
        supabase.from('conversations').select('id, created_at').in('id', convIds),
        supabase
          .from('conversation_participants')
          .select('conversation_id, user_id')
          .in('conversation_id', convIds),
        supabase
          .from('messages')
          .select('id, conversation_id, sender_id, message_type, content, created_at, read_at, deleted_for_everyone')
          .in('conversation_id', convIds)
          .order('created_at', { ascending: false }),
        supabase
          .from('hidden_conversations')
          .select('conversation_id, hidden_at')
          .eq('user_id', currentUserId),
      ]);

    const hiddenMap = new Map((hiddenConvs || []).map((h) => [h.conversation_id, h.hidden_at]));

    const peerIds = [
      ...new Set((parts || []).map((p) => p.user_id).filter((id) => id !== currentUserId)),
    ];
    const { data: peers } = peerIds.length
      ? await supabase
          .from('users')
          .select('id, username, profile_picture, is_online, last_seen')
          .in('id', peerIds)
      : { data: [] };

    const peerMap = new Map((peers || []).map((u) => [u.id, u]));
    const convMap = new Map((convs || []).map((c) => [c.id, c]));

    return convIds
      .filter((convId) => {
        const hiddenAt = hiddenMap.get(convId);
        if (!hiddenAt) return true;
        const latestMsg = (msgs || []).find((m) => m.conversation_id === convId);
        return latestMsg ? new Date(latestMsg.created_at) > new Date(hiddenAt) : false;
      })
      .map((convId) => {
        const peerPart = (parts || []).find(
          (p) => p.conversation_id === convId && p.user_id !== currentUserId
        );
        const peer = peerPart ? peerMap.get(peerPart.user_id) : null;
        const convMsgs = (msgs || []).filter((m) => m.conversation_id === convId);
        const lastMsg = convMsgs[0] || null;
        const unreadCount = convMsgs.filter(
          (m) => m.sender_id !== currentUserId && !m.read_at && !m.deleted_for_everyone
        ).length;

        return {
          id: convId,
          peer_id: peer?.id || null,
          peer_username: peer?.username || 'Pengguna',
          peer_avatar: peer?.profile_picture || null,
          peer_online: Boolean(peer?.is_online),
          peer_last_seen: peer?.last_seen || null,
          last_content: lastMsg?.deleted_for_everyone
            ? 'Pesan ini telah dihapus'
            : lastMsg?.content || (lastMsg ? `[${lastMsg.message_type}]` : null),
          last_type: lastMsg?.message_type || null,
          last_at: lastMsg?.created_at || convMap.get(convId)?.created_at || null,
          unread_count: unreadCount,
        };
      })
      .sort((a, b) => new Date(b.last_at || 0) - new Date(a.last_at || 0));
  }

  async function fetchNotifications(currentUserId = user?.id) {
    if (!supabase || !currentUserId) return [];
    const { data } = await supabase
      .from('notifications')
      .select('id, type, reference_id, actor_id, preview, created_at')
      .eq('user_id', currentUserId)
      .order('created_at', { ascending: false })
      .limit(30);
    return data || [];
  }

  async function fetchStories(currentUserId = user?.id, mutualIds = mutualContactIds) {
    if (!supabase || !currentUserId) return [];
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const { data, error: stErr } = await supabase
      .from('stories')
      .select('id, user_id, media_path, media_type, caption, bg_class, created_at')
      .gte('created_at', since)
      .order('created_at', { ascending: false });

    if (stErr) {
      setError(`Gagal memuat story: ${stErr.message}`);
      return [];
    }

    const allowedOwners = new Set([currentUserId, ...(mutualIds || [])]);
    const rows = (data || []).filter((r) => allowedOwners.has(r.user_id));

    const userIds = [...new Set(rows.map((r) => r.user_id))];
    const { data: users } = userIds.length
      ? await supabase.from('users').select('id, username, profile_picture').in('id', userIds)
      : { data: [] };
    const userMap = new Map((users || []).map((u) => [u.id, u]));

    const grouped = new Map();
    for (const s of rows) {
      const owner = userMap.get(s.user_id);
      if (!grouped.has(s.user_id)) {
        grouped.set(s.user_id, {
          user_id: s.user_id,
          username: owner?.username || 'Pengguna',
          avatar: owner?.profile_picture || null,
          items: [],
        });
      }
      const cleanPath = s.media_path ? normalizeStoragePath(s.media_path, MEDIA_BUCKET) : '';
      grouped.get(s.user_id).items.push({
        ...s,
        media_path: cleanPath || null,
        media_url: cleanPath ? getStorageUrl(cleanPath) : '',
      });
    }
    return [...grouped.values()];
  }

  async function refreshAll(currentUserId = user?.id) {
    if (!currentUserId) return;
    const contactState = await fetchContactState(currentUserId).catch(() => ({
      mine: [],
      mutual: [],
      list: [],
    }));
    const [convs, storyGroups, notifs] = await Promise.all([
      fetchConversations(currentUserId).catch(() => []),
      fetchStories(currentUserId, contactState.mutual).catch(() => []),
      fetchNotifications(currentUserId).catch(() => []),
    ]);
    setConversations(convs);
    setStories(storyGroups);
    setNotifications(notifs);
    return { convs, storyGroups, notifs };
  }

  useEffect(() => {
    let mounted = true;
    async function bootstrapAuth() {
      try {
        if (!supabase) {
          setError('VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum diatur');
          return;
        }
        const { data } = await supabase.auth.getSession();
        const authUser = data?.session?.user;
        if (authUser && mounted) {
          const profile = await ensureProfile(authUser);
          const mapped = mapAuthUser(authUser, profile);
          setUser(mapped);
          setProfileForm({
            username: mapped.username,
            bio: mapped.bio || '',
            new_password: '',
          });
        }
      } catch (err) {
        if (mounted) setError(err.message || 'Gagal memuat sesi');
      } finally {
        if (mounted) setLoading(false);
      }
    }
    bootstrapAuth();

    const { data: sub } = supabase
      ? supabase.auth.onAuthStateChange(async (_event, session) => {
          if (!mounted) return;
          const authUser = session?.user || null;
          if (!authUser) {
            setUser(null);
            return;
          }
          const profile = await ensureProfile(authUser);
          const mapped = mapAuthUser(authUser, profile);
          setUser(mapped);
          setProfileForm({
            username: mapped.username,
            bio: mapped.bio || '',
            new_password: '',
          });
        })
      : { data: { subscription: { unsubscribe: () => {} } } };

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function handleGoogleLogin() {
    setError('');
    if (!supabase) {
      setError('Konfigurasi Supabase belum diatur');
      return;
    }
    const { error: oauthErr } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (oauthErr) setError(oauthErr.message);
  }

  useEffect(() => {
    if (!user) return;
    refreshAll(user.id).catch(() => {});
    socket.connect();

    const onNewMessage = ({ message, notification }) => {
      if (!message) return;
      if (notification) {
        setNotifications((prev) => [notification, ...prev]);
        showToast('Pesan baru masuk');
      }
      if (message.conversation_id === activeConvId) {
        setMessages((prev) =>
          prev.some((m) => m.id === message.id) ? prev : [...prev, message]
        );
        socket.emit('message:read', { conversationId: activeConvId });
      }
      fetchConversations(user.id).then(setConversations).catch(() => {});
    };

    const onReadAck = ({ conversationId, readAt }) => {
      if (conversationId === activeConvId) {
        setMessages((prev) =>
          prev.map((m) => (m.sender_id === user.id ? { ...m, read_at: readAt } : m))
        );
      }
    };

    socket.on('message:new', onNewMessage);
    socket.on('message:read_ack', onReadAck);
    return () => {
      socket.off('message:new', onNewMessage);
      socket.off('message:read_ack', onReadAck);
      socket.disconnect();
    };
  }, [user, activeConvId]);

  useEffect(() => {
    if (!supabase || !user?.id || !activeConvId) return;

    const channel = supabase
      .channel(`room-messages-${activeConvId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${activeConvId}`,
        },
        (payload) => {
          const updated = payload.new;
          if (!updated?.id) return;
          setMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m))
          );
          fetchConversations(user.id).then(setConversations).catch(() => {});
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${activeConvId}`,
        },
        (payload) => {
          const deletedId = payload.old?.id;
          if (!deletedId) return;
          setMessages((prev) => prev.filter((m) => m.id !== deletedId));
          fetchConversations(user.id).then(setConversations).catch(() => {});
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, activeConvId]);

  async function openConversation(convId) {
    if (!supabase || !user) return;
    setActiveConvId(convId);
    setTab('chat');
    setMobilePane('room');
    socket.emit('conversation:join', convId);

    await supabase
      .from('messages')
      .update({ read_at: new Date().toISOString() })
      .eq('conversation_id', convId)
      .neq('sender_id', user.id)
      .is('read_at', null);

    const [{ data: msgs }, { data: hiddenRows }] = await Promise.all([
      supabase
        .from('messages')
        .select('id, conversation_id, sender_id, message_type, content, media_path, media_name, created_at, read_at, deleted_for_everyone')
        .eq('conversation_id', convId)
        .order('created_at', { ascending: true }),
      supabase
        .from('hidden_messages')
        .select('message_id')
        .eq('user_id', user.id),
    ]);

    setHiddenMessageIds((hiddenRows || []).map((r) => r.message_id));
    setMessages(msgs || []);
    socket.emit('message:read', { conversationId: convId });
    const convs = await fetchConversations(user.id);
    setConversations(convs);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setInfoMsg('');
    setSubmitting(true);

    const fd = new FormData(e.currentTarget);
    const payload = Object.fromEntries(fd.entries());

    try {
      if (!supabase) throw new Error('Konfigurasi Supabase belum ada');
      if (authMode === 'login') {
        const email = String(payload.email || '').trim();
        const password = String(payload.password || '');
        const { data, error: signErr } = await supabase.auth.signInWithPassword({ email, password });
        if (signErr) throw signErr;
        const profile = await ensureProfile(data.user);
        setUser(mapAuthUser(data.user, profile));
      } else {
        const email = String(payload.email || '').trim();
        const username = String(payload.username || '').trim().toLowerCase().replace(/^@/, '');
        const phoneNumber = String(payload.phone_number || '').trim();
        const password = String(payload.password || '');
        const confirmPassword = String(payload.confirm_password || '');
        if (password.length < 8) throw new Error('Password minimal 8 karakter');
        if (password !== confirmPassword) throw new Error('Konfirmasi password tidak cocok');

        const { data, error: upErr } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { username, phone_number: phoneNumber } },
        });
        if (upErr) throw upErr;
        if (!data.session) {
          setInfoMsg('Akun terdaftar. Cek inbox/Spam untuk verifikasi email lalu login.');
          return;
        }
        const profile = await ensureProfile(data.user);
        setUser(mapAuthUser(data.user, profile));
      }
    } catch (err) {
      setError(err.message || 'Gagal autentikasi');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSearch(q) {
    setSearchQuery(q);
    if (!supabase || !user) return;
    const clean = q.trim().toLowerCase().replace(/^@/, '');
    if (!clean) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const { data, error: qErr } = await supabase
        .from('users')
        .select('id, username, bio, profile_picture')
        .neq('id', user.id)
        .ilike('username', `%${clean}%`)
        .limit(15);

      if (qErr) throw qErr;
      setSearchResults(data || []);
    } catch (err) {
      setError(err.message || 'Gagal mencari username');
    } finally {
      setSearching(false);
    }
  }

  async function handleSaveContact(targetUser) {
    if (!supabase || !user || !targetUser) return;
    const alreadySaved = myContactIds.includes(targetUser.id);

    if (alreadySaved) {
      const { error: delErr } = await supabase
        .from('contacts')
        .delete()
        .eq('user_id', user.id)
        .eq('contact_user_id', targetUser.id);
      if (delErr) return setError(delErr.message);
      showToast(`@${targetUser.username} dihapus dari kontak`);
    } else {
      const { error: insErr } = await supabase
        .from('contacts')
        .upsert(
          { user_id: user.id, contact_user_id: targetUser.id },
          { onConflict: 'user_id,contact_user_id' }
        );
      if (insErr) return setError(insErr.message);
      showToast(`@${targetUser.username} disimpan ke kontak`);
    }

    await refreshAll(user.id);
  }

  async function startChatWith(targetUserId) {
    if (!supabase || !user || targetUserId === user.id) return;
    const { data: myConvs } = await supabase
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', user.id);
    const myIds = (myConvs || []).map((r) => r.conversation_id);

    if (myIds.length) {
      const { data: shared } = await supabase
        .from('conversation_participants')
        .select('conversation_id')
        .eq('user_id', targetUserId)
        .in('conversation_id', myIds)
        .limit(1);
      if (shared?.[0]?.conversation_id) {
        await supabase
          .from('hidden_conversations')
          .delete()
          .eq('user_id', user.id)
          .eq('conversation_id', shared[0].conversation_id);
        await openConversation(shared[0].conversation_id);
        return;
      }
    }

    const { data: conv, error: convErr } = await supabase
      .from('conversations')
      .insert({})
      .select('id')
      .single();
    if (convErr) {
      setError(convErr.message);
      return;
    }

    await supabase.from('conversation_participants').insert([
      { conversation_id: conv.id, user_id: user.id },
      { conversation_id: conv.id, user_id: targetUserId },
    ]);

    await openConversation(conv.id);
  }

  async function sendDirectText(targetUserId, contentText) {
    if (!supabase || !user || !contentText.trim()) return;
    const { data: myConvs } = await supabase
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', user.id);
    const myIds = (myConvs || []).map((r) => r.conversation_id);

    let convId = null;
    if (myIds.length) {
      const { data: shared } = await supabase
        .from('conversation_participants')
        .select('conversation_id')
        .eq('user_id', targetUserId)
        .in('conversation_id', myIds)
        .limit(1);
      convId = shared?.[0]?.conversation_id || null;
    }

    if (!convId) {
      const { data: conv, error: convErr } = await supabase
        .from('conversations')
        .insert({})
        .select('id')
        .single();
      if (convErr) throw convErr;
      convId = conv.id;
      await supabase.from('conversation_participants').insert([
        { conversation_id: convId, user_id: user.id },
        { conversation_id: convId, user_id: targetUserId },
      ]);
    }

    const { error: msgErr } = await supabase.from('messages').insert({
      conversation_id: convId,
      sender_id: user.id,
      message_type: 'text',
      content: contentText.trim(),
    });
    if (msgErr) throw msgErr;

    await supabase.from('notifications').insert({
      user_id: targetUserId,
      type: 'story_reply',
      reference_id: convId,
      actor_id: user.id,
      preview: contentText.trim(),
    });

    return convId;
  }

  async function handleReplyStory(e) {
    e.preventDefault();
    if (!activeStoryGroup || !storyReply.trim()) return;
    setSubmitting(true);
    try {
      const replyText = `Balas story: ${storyReply.trim()}`;
      const convId = await sendDirectText(activeStoryGroup.user_id, replyText);
      setStoryReply('');
      setActiveStoryGroup(null);
      await refreshAll(user.id);
      if (convId) await openConversation(convId);
      showToast('Balasan story terkirim');
    } catch (err) {
      setError(err.message || 'Gagal membalas story');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    if (!supabase || !user || !activeConvId || (!text.trim() && !file)) return;

    let messageType = 'text';
    let mediaPath = null;
    let mediaMime = null;
    let mediaName = null;

    if (file) {
      const ext = file.name.includes('.') ? `.${file.name.split('.').pop().toLowerCase()}` : '';
      mediaPath = `messages/${activeConvId}/${user.id}-${Date.now()}${ext}`;
      mediaMime = file.type || 'application/octet-stream';
      mediaName = file.name;
      if (mediaMime.startsWith('image/')) messageType = 'image';
      else if (mediaMime.startsWith('video/')) messageType = 'video';
      else messageType = 'file';

      const { error: upErr } = await supabase.storage
        .from(MEDIA_BUCKET)
        .upload(mediaPath, file, { contentType: mediaMime, upsert: false });
      if (upErr) {
        setError(upErr.message);
        return;
      }
    }

    const content = text.trim();
    const { data: msg, error: msgErr } = await supabase
      .from('messages')
      .insert({
        conversation_id: activeConvId,
        sender_id: user.id,
        message_type: messageType,
        content,
        media_path: mediaPath,
        media_mime: mediaMime,
        media_name: mediaName,
      })
      .select('id, conversation_id, sender_id, message_type, content, media_path, media_name, created_at, read_at, deleted_for_everyone')
      .single();

    if (msgErr) {
      setError(msgErr.message);
      return;
    }

    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    setText('');
    setFile(null);
    await refreshAll(user.id);
  }

  async function handleDeleteMessageForMe(msg) {
    if (!supabase || !user || !msg || msg.sender_id !== user.id) return;
    const { error: err } = await supabase
      .from('hidden_messages')
      .upsert({ user_id: user.id, message_id: msg.id }, { onConflict: 'user_id,message_id' });
    if (err) return setError(err.message);
    setHiddenMessageIds((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]));
    setDeleteTarget(null);
    showToast('Pesan dihapus untuk Anda');
  }

  async function handleDeleteMessageForEveryone(msg) {
    if (!supabase || !user || !msg || msg.sender_id !== user.id) return;

    if (msg.media_path) {
      const cleanPath = normalizeStoragePath(msg.media_path, MEDIA_BUCKET);
      await supabase.storage.from(MEDIA_BUCKET).remove([cleanPath]).catch(() => {});
    }

    const { error: err } = await supabase
      .from('messages')
      .update({
        deleted_for_everyone: true,
        deleted_at: new Date().toISOString(),
        content: null,
        media_path: null,
        media_name: null,
      })
      .eq('id', msg.id)
      .eq('sender_id', user.id);
    if (err) return setError(err.message);

    setMessages((prev) =>
      prev.map((m) =>
        m.id === msg.id
          ? { ...m, deleted_for_everyone: true, content: null, media_path: null, media_name: null }
          : m
      )
    );
    setDeleteTarget(null);
    await refreshAll(user.id);
    showToast('Pesan dihapus untuk semua');
  }

  async function handleHideConversationForMe(convId) {
    if (!supabase || !user || !convId) return;
    const { error: err } = await supabase
      .from('hidden_conversations')
      .upsert(
        { user_id: user.id, conversation_id: convId, hidden_at: new Date().toISOString() },
        { onConflict: 'user_id,conversation_id' }
      );
    if (err) return setError(err.message);

    setConversations((prev) => prev.filter((c) => c.id !== convId));
    if (activeConvId === convId) {
      setActiveConvId(null);
      setMessages([]);
      setMobilePane('list');
    }
    setDeleteTarget(null);
    showToast('Riwayat chat disembunyikan untuk Anda');
  }

  async function handleUploadStory(e) {
    e.preventDefault();
    if (!supabase || !user) return;
    const captionTrim = storyCaption.trim();
    if (!storyFile && !captionTrim) {
      setError('Isi caption/teks atau pilih gambar/video untuk story.');
      return;
    }

    setError('');
    setSubmitting(true);
    let uploadedPath = null;

    try {
      let mediaType = 'text';

      if (storyFile) {
        const safeName = storyFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        uploadedPath = `stories/${user.id}/${Date.now()}-${safeName}`;
        mediaType = storyFile.type.startsWith('video/') ? 'video' : 'image';

        const { error: upErr } = await supabase.storage
          .from(MEDIA_BUCKET)
          .upload(uploadedPath, storyFile, {
            contentType: storyFile.type || 'application/octet-stream',
            upsert: false,
          });
        if (upErr) throw new Error(`Upload storage gagal (${MEDIA_BUCKET}): ${upErr.message}`);
      }

      const { error: insErr } = await supabase.from('stories').insert({
        user_id: user.id,
        media_path: uploadedPath,
        media_type: mediaType,
        caption: captionTrim,
        bg_class: storyBg,
        created_at: new Date().toISOString(),
      });
      if (insErr) throw new Error(`Simpan story gagal: ${insErr.message}`);

      setStoryFile(null);
      setStoryCaption('');
      setShowStoryModal(false);
      await refreshAll(user.id);
      showToast('Story berhasil diposting');
    } catch (err) {
      if (uploadedPath) {
        await supabase.storage.from(MEDIA_BUCKET).remove([uploadedPath]).catch(() => {});
      }
      setError(err.message || 'Gagal posting story');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteStory(storyOrId) {
    if (!supabase || !user) return;
    const story = typeof storyOrId === 'object' ? storyOrId : { id: storyOrId };
    if (!story?.id) return;

    setError('');

    if (story.media_path) {
      const cleanPath = normalizeStoragePath(story.media_path, MEDIA_BUCKET);
      await supabase.storage.from(MEDIA_BUCKET).remove([cleanPath]).catch(() => {});
    }

    const { data: deletedRows, error: delErr } = await supabase
      .from('stories')
      .delete()
      .eq('id', story.id)
      .eq('user_id', user.id)
      .select('id');

    if (delErr) {
      setError(`Hapus story gagal: ${delErr.message}`);
      showToast('Gagal menghapus story');
      return;
    }

    if (!deletedRows || deletedRows.length === 0) {
      setError('Story tidak terhapus (cek policy RLS delete atau kepemilikan user_id).');
      showToast('Story tidak terhapus');
      return;
    }

    setActiveStoryGroup((prev) => {
      if (!prev) return null;
      const remaining = (prev.items || []).filter((it) => it.id !== story.id);
      return remaining.length ? { ...prev, items: remaining } : null;
    });

    await refreshAll(user.id);
    showToast('Story dihapus');
  }

  function onAvatarChange(e) {
    const f = e.target.files?.[0] || null;
    setAvatarFile(f);
    if (f) setAvatarPreview(URL.createObjectURL(f));
  }

  async function handleProfileSave(e) {
    e.preventDefault();
    if (!supabase || !user) return;
    setError('');
    setSubmitting(true);

    try {
      let avatarPath = user.profile_picture || null;

      if (avatarFile) {
        const ext = avatarFile.name.includes('.')
          ? `.${avatarFile.name.split('.').pop().toLowerCase()}`
          : '.jpg';
        avatarPath = `avatars/${user.id}-${Date.now()}${ext}`;
        const { error: upErr } = await supabase.storage
          .from(MEDIA_BUCKET)
          .upload(avatarPath, avatarFile, {
            contentType: avatarFile.type || 'image/jpeg',
            upsert: true,
          });
        if (upErr) throw upErr;
      }

      const cleanUsername = profileForm.username.trim().toLowerCase().replace(/^@/, '');
      const { data, error: upErr } = await supabase
        .from('users')
        .update({
          username: cleanUsername,
          bio: profileForm.bio,
          profile_picture: avatarPath,
        })
        .eq('id', user.id)
        .select('id, username, phone_number, bio, profile_picture')
        .single();
      if (upErr) throw upErr;

      if (profileForm.new_password) {
        const { error: pwErr } = await supabase.auth.updateUser({ password: profileForm.new_password });
        if (pwErr) throw pwErr;
      }

      setUser((prev) => ({ ...prev, ...data }));
      setAvatarFile(null);
      setAvatarPreview('');
      setProfileForm((prev) => ({ ...prev, new_password: '' }));
      showToast('Profil & foto bulat tersimpan');
    } catch (err) {
      setError(err.message || 'Gagal menyimpan profil');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    await socket.disconnect().catch(() => {});
    if (supabase) await supabase.auth.signOut().catch(() => {});
    setUser(null);
    setActiveConvId(null);
    setMobilePane('list');
  }

  if (loading) {
    return (
      <div className="min-h-dvh bg-dot-mint flex items-center justify-center font-bold px-4">
        Memuat EXCHAT...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-dvh bg-dot-cream flex items-center justify-center p-4 overflow-x-hidden">
        <div className="w-full max-w-md bg-white neo-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-black tracking-tight">WANGCHAT</h1>
            <span className="text-xs font-bold px-2 py-1 rounded bg-emerald-300 border border-neutral-900">
              EXCHAT
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className={`flex-1 py-2 rounded-xl font-bold neo-btn ${
                authMode === 'login' ? 'bg-amber-300' : 'bg-white'
              }`}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('register')}
              className={`flex-1 py-2 rounded-xl font-bold neo-btn ${
                authMode === 'register' ? 'bg-amber-300' : 'bg-white'
              }`}
            >
              Daftar
            </button>
          </div>
          {error && (
            <div className="bg-rose-200 border-2 border-neutral-900 p-2.5 rounded-xl text-sm font-semibold">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="bg-emerald-200 border-2 border-neutral-900 p-2.5 rounded-xl text-sm font-semibold">
              {infoMsg}
            </div>
          )}
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'login' ? (
              <>
                <input name="email" type="email" placeholder="Email terdaftar" className="w-full neo-card rounded-xl px-3 py-2.5" required />
                <input name="password" type="password" placeholder="Password" className="w-full neo-card rounded-xl px-3 py-2.5" required />
              </>
            ) : (
              <>
                <input name="email" type="email" placeholder="Email aktif" className="w-full neo-card rounded-xl px-3 py-2.5" required />
                <input name="username" placeholder="Username unik" className="w-full neo-card rounded-xl px-3 py-2.5" required />
                <input name="phone_number" placeholder="Nomor telepon (opsional)" className="w-full neo-card rounded-xl px-3 py-2.5" />
                <input name="password" type="password" placeholder="Password (min 8 karakter)" className="w-full neo-card rounded-xl px-3 py-2.5" required />
                <input name="confirm_password" type="password" placeholder="Konfirmasi password" className="w-full neo-card rounded-xl px-3 py-2.5" required />
              </>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="w-full neo-btn bg-pink-500 text-white py-2.5 rounded-xl font-black disabled:opacity-60"
            >
              {submitting ? 'Memproses...' : authMode === 'login' ? 'Masuk ke WANGCHAT' : 'Daftar Akun'}
            </button>
          </form>
          <button
            type="button"
            onClick={handleGoogleLogin}
            className="w-full neo-btn bg-amber-200 text-neutral-900 py-2.5 rounded-xl font-black"
          >
            Lanjutkan dengan Google (Supabase)
          </button>
        </div>
      </div>
    );
  }

  const activeConv = conversations.find((c) => c.id === activeConvId);
  const visibleMessages = messages.filter((m) => !hiddenMessageIds.includes(m.id));
  const isMobileChatFullscreen = tab === 'chat' && mobilePane === 'room' && Boolean(activeConv);
  const bgClass =
    tab === 'profile' || tab === 'settings'
      ? 'bg-dot-rose'
      : tab === 'home'
        ? 'bg-dot-cream'
        : 'bg-dot-mint';

  return (
    <div className={`min-h-dvh ${bgClass} flex flex-col overflow-x-hidden ${isMobileChatFullscreen ? 'pb-0' : 'pb-16 md:pb-0'}`}>
      {toast && (
        <div className="fixed top-4 right-3 z-50 bg-amber-300 neo-card px-3.5 py-2 rounded-xl font-bold text-xs">
          {toast}
        </div>
      )}

      {!isMobileChatFullscreen && (
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b-2 border-neutral-900 px-3 py-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('profile');
              setMobilePane('room');
            }}
            className="flex items-center gap-2 min-w-0 text-left"
          >
            <AvatarCircle src={user.profile_picture} name={user.username} size="w-9 h-9" />
            <div className="min-w-0">
              <div className="font-black text-base leading-none truncate">WANGCHAT</div>
              <div className="text-[11px] font-bold text-neutral-600 truncate">@{user.username}</div>
            </div>
          </button>

          <div className="hidden md:flex items-center gap-1.5">
            {['home', 'chat', 'contacts', 'profile', 'settings'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`neo-btn px-3 py-1 rounded-lg text-xs font-bold capitalize ${
                  tab === t ? 'bg-emerald-300' : 'bg-white'
                }`}
              >
                {t === 'contacts' ? 'Kontak' : t}
              </button>
            ))}
            <button type="button" onClick={handleLogout} className="neo-btn bg-rose-500 text-white px-3 py-1 rounded-lg text-xs font-bold">
              Logout
            </button>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="md:hidden neo-btn bg-rose-500 text-white px-2.5 py-1.5 rounded-lg text-xs font-bold shrink-0"
          >
            Keluar
          </button>
        </header>
      )}

      {error && !isMobileChatFullscreen && (
        <div className="mx-3 mt-2 bg-rose-200 border-2 border-neutral-900 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>✕</button>
        </div>
      )}

      <main
        className={
          isMobileChatFullscreen
            ? 'flex-1 w-full flex flex-col h-dvh'
            : 'flex-1 max-w-6xl w-full mx-auto p-3 grid grid-cols-1 md:grid-cols-12 gap-3'
        }
      >
        {!isMobileChatFullscreen && (
          <section
            className={`md:col-span-4 bg-white neo-card rounded-2xl p-3 flex flex-col gap-3 ${
              mobilePane === 'room' && tab === 'chat' ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex-1 min-w-0">
                <StoryBar
                  currentUser={user}
                  stories={stories}
                  onOpenUpload={() => setShowStoryModal(true)}
                  onOpenStory={(group) => setActiveStoryGroup(group)}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowStoryModal(true)}
                className="neo-btn bg-amber-300 px-2.5 py-2 rounded-xl text-xs font-black shrink-0"
              >
                + Story
              </button>
            </div>

            <div className="flex gap-1.5">
              <input
                value={searchQuery}
                onChange={(e) => handleSearch(e.target.value)}
                placeholder="Cari username saja..."
                className="flex-1 min-w-0 neo-card rounded-xl px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => handleSearch(searchQuery)}
                className="neo-btn bg-emerald-300 px-3 py-2 rounded-xl text-xs font-black shrink-0"
              >
                Cari
              </button>
            </div>

            {searching && <div className="text-xs font-semibold text-neutral-600">Mencari username...</div>}

            {(searchResults.length > 0 || searchQuery.trim()) && !searching && (
              <div className="space-y-1.5 bg-amber-50 p-2.5 rounded-xl border-2 border-neutral-900 max-h-52 overflow-y-auto">
                {searchResults.length === 0 ? (
                  <div className="text-xs text-neutral-600">Username tidak ditemukan.</div>
                ) : (
                  searchResults.map((u) => {
                    const saved = myContactIds.includes(u.id);
                    return (
                      <div key={u.id} className="flex items-center justify-between gap-2 text-sm py-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <AvatarCircle src={u.profile_picture} name={u.username} size="w-8 h-8" />
                          <div className="font-bold truncate">@{u.username}</div>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleSaveContact(u)}
                            className={`neo-btn px-2 py-1 rounded-lg text-xs font-bold ${
                              saved ? 'bg-neutral-200' : 'bg-amber-200'
                            }`}
                          >
                            {saved ? 'Tersimpan' : '+ Kontak'}
                          </button>
                          <button
                            type="button"
                            onClick={() => startChatWith(u.id)}
                            className="neo-btn bg-emerald-400 px-2.5 py-1 rounded-lg text-xs font-bold"
                          >
                            Chat
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'contacts' && (
              <div className="space-y-2">
                <h2 className="font-black text-sm">Kontak Tersimpan</h2>
                {contacts.length === 0 ? (
                  <p className="text-xs text-neutral-600">Belum ada kontak. Cari username lalu klik + Kontak.</p>
                ) : (
                  contacts.map((c) => (
                    <div key={c.id} className="flex items-center justify-between p-2 rounded-xl border-2 border-neutral-900 bg-neutral-50 gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <AvatarCircle src={c.profile_picture} name={c.username} size="w-8 h-8" />
                        <div className="min-w-0">
                          <div className="font-bold text-sm truncate">@{c.username}</div>
                          <div className="text-[10px] font-semibold text-neutral-600">
                            {c.isMutual ? 'Mutual (Story aktif)' : 'Menunggu save balik'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => startChatWith(c.id)}
                        className="neo-btn bg-emerald-300 px-2.5 py-1 rounded-lg text-xs font-bold shrink-0"
                      >
                        Chat
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === 'home' && (
              <div className="space-y-2">
                <h2 className="font-black text-sm">Notifikasi Terbaru</h2>
                {notifications.length === 0 ? (
                  <p className="text-xs text-neutral-600">Belum ada notifikasi.</p>
                ) : (
                  notifications.slice(0, 6).map((n) => (
                    <div key={n.id} className="p-2 rounded-xl border border-neutral-900 bg-neutral-50 text-xs">
                      <span className="font-bold">Notif:</span> {n.preview}
                    </div>
                  ))
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2">
              {conversations.length === 0 ? (
                <div className="neo-card rounded-xl p-4 text-center text-sm font-semibold bg-neutral-50">
                  Belum ada chat. Cari username untuk mulai.
                </div>
              ) : (
                conversations.map((c) => (
                  <div
                    key={c.id}
                    className={`w-full p-2.5 rounded-xl neo-card flex items-center justify-between gap-2 ${
                      c.id === activeConvId ? 'bg-emerald-200' : 'bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => openConversation(c.id)}
                      className="flex-1 text-left flex items-center gap-2.5 min-w-0"
                    >
                      <AvatarCircle src={c.peer_avatar} name={c.peer_username} size="w-10 h-10" />
                      <div className="min-w-0">
                        <div className="font-black text-sm flex items-center gap-1.5 truncate">
                          {c.peer_username}
                          <span className={`w-2 h-2 rounded-full shrink-0 ${c.peer_online ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                        </div>
                        <div className="text-xs text-neutral-700 truncate">
                          {c.last_content || 'Belum ada pesan'}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {c.unread_count > 0 && (
                        <span className="bg-pink-500 text-white text-xs font-black px-2 py-0.5 rounded-full border border-neutral-900">
                          {c.unread_count}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ type: 'conversation', convId: c.id })}
                        className="neo-btn bg-rose-200 px-2 py-1 rounded-lg text-[11px] font-black"
                      >
                        Sembunyi
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        <section
          className={
            isMobileChatFullscreen
              ? 'flex-1 bg-white flex flex-col h-full w-full'
              : `md:col-span-8 bg-white neo-card rounded-2xl p-3.5 flex flex-col min-h-[68dvh] ${
                  mobilePane === 'list' && tab === 'chat' ? 'hidden md:flex' : 'flex'
                }`
          }
        >
          {tab === 'profile' || tab === 'settings' ? (
            <form onSubmit={handleProfileSave} className="space-y-3 max-w-md w-full">
              <h2 className="font-black text-lg">
                {tab === 'profile' ? 'Profil Pengguna' : 'Pengaturan Akun'}
              </h2>

              <div className="flex items-center gap-3">
                <AvatarCircle
                  src={avatarPreview || user.profile_picture}
                  name={user.username}
                  size="w-20 h-20"
                  textSize="text-xl"
                />
                <label className="neo-btn bg-amber-200 px-3 py-2 rounded-xl text-xs font-black cursor-pointer">
                  Upload Foto Bulat
                  <input type="file" accept="image/*" onChange={onAvatarChange} className="hidden" />
                </label>
              </div>

              <input
                value={profileForm.username}
                onChange={(e) => setProfileForm({ ...profileForm, username: e.target.value })}
                className="w-full neo-card rounded-xl px-3 py-2"
                placeholder="Username"
              />
              <textarea
                value={profileForm.bio}
                onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })}
                className="w-full neo-card rounded-xl px-3 py-2"
                placeholder="Bio / Info profil"
              />
              <input
                type="password"
                value={profileForm.new_password}
                onChange={(e) => setProfileForm({ ...profileForm, new_password: e.target.value })}
                className="w-full neo-card rounded-xl px-3 py-2"
                placeholder="Password baru (opsional)"
              />
              <button
                type="submit"
                disabled={submitting}
                className="neo-btn bg-emerald-400 px-4 py-2 rounded-xl font-black disabled:opacity-60"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </form>
          ) : !activeConv ? (
            <div className="flex-1 flex items-center justify-center text-center p-6">
              <div>
                <h2 className="font-black text-xl">Pilih percakapan</h2>
                <p className="text-sm text-neutral-600 mt-1">
                  Cari username lalu klik Chat untuk memulai percakapan.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="px-3 py-2.5 border-b-2 border-neutral-900 flex items-center justify-between gap-2 bg-white">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobilePane('list')}
                    className="md:hidden neo-btn bg-white px-2.5 py-1 rounded-lg text-xs font-black"
                  >
                    ←
                  </button>
                  <AvatarCircle src={activeConv.peer_avatar} name={activeConv.peer_username} size="w-9 h-9" />
                  <div className="min-w-0">
                    <div className="font-black truncate">{activeConv.peer_username}</div>
                    <div className="text-xs text-neutral-600">
                      {activeConv.peer_online ? 'Online' : 'Offline'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget({ type: 'conversation', convId: activeConv.id })}
                  className="neo-btn bg-rose-200 px-2.5 py-1 rounded-lg text-xs font-black shrink-0"
                >
                  Sembunyi
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 bg-dot-mint p-3">
                {visibleMessages.map((m) => {
                  const mine = m.sender_id === user.id;
                  const url = getStorageUrl(m.media_path);
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[82%] neo-card rounded-2xl px-3.5 py-2 text-sm ${
                          mine ? 'bg-emerald-300' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {m.deleted_for_everyone ? (
                              <p className="italic text-neutral-600">Pesan ini telah dihapus</p>
                            ) : (
                              <>
                                {(m.message_type === 'image' || m.message_type === 'video' || m.message_type === 'file') && (
                                  <MediaMessage msg={m} url={url} />
                                )}
                                {m.content && <p className="break-words">{m.content}</p>}
                              </>
                            )}
                          </div>
                          {mine && !m.deleted_for_everyone && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ type: 'message', msg: m })}
                              className="text-xs font-black px-1 leading-none opacity-75 hover:opacity-100"
                              aria-label="Opsi pesan saya"
                            >
                              ⋯
                            </button>
                          )}
                        </div>
                        <div className="text-[10px] text-right mt-1 font-bold">
                          {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {mine && !m.deleted_for_everyone && (m.read_at ? ' ✓✓' : ' ✓')}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {showEmoji && (
                <div className="flex flex-wrap gap-2 px-3 py-1.5 bg-white border-t border-neutral-200">
                  {EMOJIS.map((em) => (
                    <button key={em} type="button" onClick={() => setText((t) => t + em)} className="text-xl">
                      {em}
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleSendMessage} className="p-2.5 bg-white border-t-2 border-neutral-900 flex items-center gap-1.5">
                <button type="button" onClick={() => setShowEmoji((v) => !v)} className="neo-btn bg-amber-200 px-2.5 py-2 rounded-xl font-bold">
                  😊
                </button>
                <label className="neo-btn bg-white px-2.5 py-2 rounded-xl font-bold cursor-pointer">
                  📎
                  <input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                </label>
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={file ? `File: ${file.name}` : 'Ketik pesan...'}
                  className="flex-1 min-w-0 neo-card rounded-xl px-3 py-2 text-sm"
                />
                <button type="submit" className="neo-btn bg-emerald-400 px-3.5 py-2 rounded-xl font-black shrink-0">
                  Kirim
                </button>
              </form>
            </>
          )}
        </section>
      </main>

      {!isMobileChatFullscreen && (
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t-2 border-neutral-900 grid grid-cols-5 py-1.5 px-1 text-[11px] font-black">
          <button type="button" onClick={() => setTab('home')} className={`py-1 rounded-lg ${tab === 'home' ? 'bg-amber-300' : ''}`}>
            Home
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('chat');
              setMobilePane('list');
            }}
            className={`py-1 rounded-lg ${tab === 'chat' ? 'bg-emerald-300' : ''}`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('contacts');
              setMobilePane('list');
              fetchContactState(user.id);
            }}
            className={`py-1 rounded-lg ${tab === 'contacts' ? 'bg-sky-200' : ''}`}
          >
            Kontak
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('profile');
              setMobilePane('room');
            }}
            className={`py-1 rounded-lg ${tab === 'profile' ? 'bg-pink-200' : ''}`}
          >
            Profil
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('settings');
              setMobilePane('room');
            }}
            className={`py-1 rounded-lg ${tab === 'settings' ? 'bg-neutral-200' : ''}`}
          >
            Setelan
          </button>
        </nav>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-3">
          <div className="bg-white neo-card rounded-2xl p-4 w-full max-w-sm space-y-2.5">
            {deleteTarget.type === 'conversation' ? (
              <>
                <h3 className="font-black text-base">Sembunyikan Riwayat Chat?</h3>
                <p className="text-xs text-neutral-600">
                  Hanya menyembunyikan chat ini di akun Anda (tidak menghapus pesan orang lain).
                </p>
                <button
                  type="button"
                  onClick={() => handleHideConversationForMe(deleteTarget.convId)}
                  className="w-full neo-btn bg-amber-200 py-2.5 rounded-xl font-black text-sm"
                >
                  Hapus untuk saya
                </button>
              </>
            ) : (
              deleteTarget.msg?.sender_id === user.id && (
                <>
                  <h3 className="font-black text-base">Hapus Pesan Anda?</h3>
                  <button
                    type="button"
                    onClick={() => handleDeleteMessageForMe(deleteTarget.msg)}
                    className="w-full neo-btn bg-amber-200 py-2.5 rounded-xl font-black text-sm"
                  >
                    Hapus untuk saya
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteMessageForEveryone(deleteTarget.msg)}
                    className="w-full neo-btn bg-rose-500 text-white py-2.5 rounded-xl font-black text-sm"
                  >
                    Hapus untuk semua
                  </button>
                </>
              )
            )}
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="w-full neo-btn bg-white py-2 rounded-xl font-bold text-sm"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {showStoryModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleUploadStory} className="bg-white neo-card rounded-2xl p-5 w-full max-w-sm space-y-3">
            <h3 className="font-black text-lg">Buat Story (Teks / Media)</h3>
            <textarea
              value={storyCaption}
              onChange={(e) => setStoryCaption(e.target.value)}
              placeholder="Tulis caption atau status teks saja..."
              rows={3}
              className="w-full neo-card rounded-xl px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              {[
                { cls: 'bg-amber-200', label: 'Kuning' },
                { cls: 'bg-emerald-200', label: 'Mint' },
                { cls: 'bg-pink-200', label: 'Pink' },
                { cls: 'bg-sky-200', label: 'Biru' },
              ].map((b) => (
                <button
                  key={b.cls}
                  type="button"
                  onClick={() => setStoryBg(b.cls)}
                  className={`flex-1 py-1.5 rounded-lg border-2 border-neutral-900 text-[11px] font-bold ${b.cls} ${
                    storyBg === b.cls ? 'ring-2 ring-neutral-900' : ''
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <input
              type="file"
              accept="image/*,video/*"
              onChange={(e) => setStoryFile(e.target.files?.[0] || null)}
              className="w-full text-xs"
            />
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => {
                  setStoryFile(null);
                  setShowStoryModal(false);
                }}
                className="neo-btn bg-white px-3 py-1.5 rounded-xl text-sm font-bold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="neo-btn bg-pink-500 text-white px-4 py-1.5 rounded-xl text-sm font-bold disabled:opacity-60"
              >
                {submitting ? 'Posting...' : 'Posting'}
              </button>
            </div>
          </form>
        </div>
      )}

      {activeStoryGroup && (
        <div className="fixed inset-0 z-50 bg-black/80 flex flex-col">
          <div className="flex-1 overflow-y-auto">
            <StoryViewer
              group={activeStoryGroup}
              currentUser={user}
              onClose={() => setActiveStoryGroup(null)}
              onDeleteStory={handleDeleteStory}
            />
          </div>

          {activeStoryGroup.user_id !== user.id && (
            <form
              onSubmit={handleReplyStory}
              className="p-3 bg-neutral-950 border-t border-white/20 flex items-center gap-2"
            >
              <input
                value={storyReply}
                onChange={(e) => setStoryReply(e.target.value)}
                placeholder={`Balas story @${activeStoryGroup.username}...`}
                className="flex-1 rounded-xl px-3 py-2 text-sm bg-white text-neutral-900"
              />
              <button
                type="submit"
                disabled={submitting}
                className="neo-btn bg-emerald-400 px-4 py-2 rounded-xl text-sm font-black disabled:opacity-60"
              >
                Balas
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
