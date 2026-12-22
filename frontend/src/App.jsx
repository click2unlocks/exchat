import { useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import { socket } from './socket';
import StoryBar from './components/StoryBar';
import StoryViewer from './components/StoryViewer';

const EMOJIS = ['😀', '😂', '🔥', '❤️', '👍', '🙏', '✨', '😎'];
const MEDIA_BUCKET = import.meta.env.VITE_SUPABASE_STORAGE_BUCKET || 'exchat-media';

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

function getStorageUrl(path) {
  if (!path) return '';
  if (String(path).startsWith('http')) return path;
  if (!supabase) return '';
  const { data } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(path);
  return data?.publicUrl || '';
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('chat');
  const [authMode, setAuthMode] = useState('login');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [showEmoji, setShowEmoji] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [stories, setStories] = useState([]);
  const [activeStoryGroup, setActiveStoryGroup] = useState(null);
  const [storyFile, setStoryFile] = useState(null);
  const [storyCaption, setStoryCaption] = useState('');
  const [showStoryModal, setShowStoryModal] = useState(false);

  const [notifications, setNotifications] = useState([]);
  const [profileForm, setProfileForm] = useState({
    username: '',
    bio: '',
    current_password: '',
    new_password: '',
  });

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

  async function fetchConversations(currentUserId = user?.id) {
    if (!supabase || !currentUserId) return [];

    const { data: myParts, error: partErr } = await supabase
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', currentUserId);
    if (partErr) throw partErr;

    const convIds = (myParts || []).map((r) => r.conversation_id);
    if (!convIds.length) return [];

    const [{ data: convs }, { data: parts }, { data: msgs }] = await Promise.all([
      supabase.from('conversations').select('id, created_at').in('id', convIds),
      supabase
        .from('conversation_participants')
        .select('conversation_id, user_id')
        .in('conversation_id', convIds),
      supabase
        .from('messages')
        .select('id, conversation_id, sender_id, message_type, content, created_at, read_at')
        .in('conversation_id', convIds)
        .order('created_at', { ascending: false }),
    ]);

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
      .map((convId) => {
        const peerPart = (parts || []).find(
          (p) => p.conversation_id === convId && p.user_id !== currentUserId
        );
        const peer = peerPart ? peerMap.get(peerPart.user_id) : null;
        const convMsgs = (msgs || []).filter((m) => m.conversation_id === convId);
        const lastMsg = convMsgs[0] || null;
        const unreadCount = convMsgs.filter(
          (m) => m.sender_id !== currentUserId && !m.read_at
        ).length;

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

  async function fetchStories() {
    if (!supabase) return [];
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data } = await supabase
      .from('stories')
      .select('id, user_id, media_path, media_type, caption, created_at')
      .gte('created_at', since)
      .order('created_at', { ascending: false });

    const rows = data || [];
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
      grouped.get(s.user_id).items.push({
        ...s,
        media_url: getStorageUrl(s.media_path),
      });
    }
    return [...grouped.values()];
  }

  async function refreshAll(currentUserId = user?.id) {
    if (!currentUserId) return;
    const [convs, storyGroups, notifs] = await Promise.all([
      fetchConversations(currentUserId).catch(() => []),
      fetchStories().catch(() => []),
      fetchNotifications(currentUserId).catch(() => []),
    ]);
    setConversations(convs);
    setStories(storyGroups);
    setNotifications(notifs);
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
            current_password: '',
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
            current_password: '',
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
      setError('VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum diatur');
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

    const onPresence = ({ user_id, is_online, last_seen }) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.peer_id === user_id
            ? { ...c, peer_online: is_online, peer_last_seen: last_seen || c.peer_last_seen }
            : c
        )
      );
    };

    socket.on('message:new', onNewMessage);
    socket.on('message:read_ack', onReadAck);
    socket.on('presence:update', onPresence);

    return () => {
      socket.off('message:new', onNewMessage);
      socket.off('message:read_ack', onReadAck);
      socket.off('presence:update', onPresence);
      socket.disconnect();
    };
  }, [user, activeConvId]);

  async function openConversation(convId) {
    if (!supabase || !user) return;
    setActiveConvId(convId);
    setTab('chat');
    socket.emit('conversation:join', convId);

    await supabase
      .from('messages')
      .update({ read_at: new Date().toISOString() })
      .eq('conversation_id', convId)
      .neq('sender_id', user.id)
      .is('read_at', null);

    const { data: msgs } = await supabase
      .from('messages')
      .select('id, conversation_id, sender_id, message_type, content, media_path, media_name, created_at, read_at')
      .eq('conversation_id', convId)
      .order('created_at', { ascending: true });

    setMessages(msgs || []);
    socket.emit('message:read', { conversationId: convId });
    const convs = await fetchConversations(user.id);
    setConversations(convs);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setError('');
    if (!supabase) {
      setError('Konfigurasi Supabase belum ada');
      return;
    }

    const fd = new FormData(e.currentTarget);
    const payload = Object.fromEntries(fd.entries());

    try {
      if (authMode === 'login') {
        const email = String(payload.email || '').trim();
        const password = String(payload.password || '');
        if (!email) throw new Error('Masukkan email yang terdaftar');

        const { data, error: signErr } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signErr) throw signErr;

        const profile = await ensureProfile(data.user);
        const mapped = mapAuthUser(data.user, profile);
        setUser(mapped);
        setProfileForm({
          username: mapped.username,
          bio: mapped.bio || '',
          current_password: '',
          new_password: '',
        });
      } else {
        const email = String(payload.email || '').trim();
        const username = String(payload.username || '').trim().toLowerCase();
        const phoneNumber = String(payload.phone_number || '').trim();
        const password = String(payload.password || '');
        const confirmPassword = String(payload.confirm_password || '');

        if (!email) throw new Error('Email wajib diisi untuk daftar Supabase');
        if (password.length < 8) throw new Error('Password minimal 8 karakter');
        if (password !== confirmPassword) throw new Error('Konfirmasi password tidak cocok');

        const { data, error: upErr } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              username,
              phone_number: phoneNumber,
            },
          },
        });
        if (upErr) throw upErr;

        if (!data.session) {
          showToast('Akun dibuat. Cek email untuk verifikasi (atau matikan Confirm email di Supabase).');
          return;
        }

        const profile = await ensureProfile(data.user);
        const mapped = mapAuthUser(data.user, profile);
        setUser(mapped);
      }
    } catch (err) {
      setError(err.message || 'Gagal autentikasi');
    }
  }

  async function handleSearch(q) {
    setSearchQuery(q);
    if (!supabase || !q.trim()) return setSearchResults([]);
    const { data } = await supabase
      .from('users')
      .select('id, username')
      .ilike('username', `%${q.trim()}%`)
      .limit(10);
    setSearchResults((data || []).filter((u) => u.id !== user?.id));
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
        setSearchQuery('');
        setSearchResults([]);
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

    setSearchQuery('');
    setSearchResults([]);
    await openConversation(conv.id);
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
      .select('id, conversation_id, sender_id, message_type, content, media_path, media_name, created_at, read_at')
      .single();

    if (msgErr) {
      setError(msgErr.message);
      return;
    }

    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    setText('');
    setFile(null);

    const { data: peers } = await supabase
      .from('conversation_participants')
      .select('user_id')
      .eq('conversation_id', activeConvId)
      .neq('user_id', user.id);

    if (peers?.length) {
      await supabase.from('notifications').insert(
        peers.map((p) => ({
          user_id: p.user_id,
          type: 'message',
          reference_id: msg.id,
          actor_id: user.id,
          preview: content || `[${messageType}]`,
        }))
      );
    }

    await refreshAll(user.id);
  }

  async function handleUploadStory(e) {
    e.preventDefault();
    if (!supabase || !user || !storyFile) return;

    const ext = storyFile.name.includes('.')
      ? `.${storyFile.name.split('.').pop().toLowerCase()}`
      : '';
    const storagePath = `stories/${user.id}/${Date.now()}${ext}`;
    const mediaType = storyFile.type.startsWith('video/') ? 'video' : 'image';

    const { error: upErr } = await supabase.storage
      .from(MEDIA_BUCKET)
      .upload(storagePath, storyFile, { contentType: storyFile.type, upsert: false });
    if (upErr) {
      setError(upErr.message);
      return;
    }

    const { error: insErr } = await supabase.from('stories').insert({
      user_id: user.id,
      media_path: storagePath,
      media_type: mediaType,
      caption: storyCaption.trim(),
    });
    if (insErr) {
      setError(insErr.message);
      return;
    }

    setStoryFile(null);
    setStoryCaption('');
    setShowStoryModal(false);
    await refreshAll(user.id);
    showToast('Story diposting (aktif 24 jam)');
  }

  async function handleDeleteStory(storyId) {
    if (!supabase || !user) return;
    await supabase.from('stories').delete().eq('id', storyId).eq('user_id', user.id);
    setActiveStoryGroup(null);
    await refreshAll(user.id);
  }

  async function handleProfileSave(e) {
    e.preventDefault();
    if (!supabase || !user) return;

    const { data, error: upErr } = await supabase
      .from('users')
      .update({
        username: profileForm.username.trim().toLowerCase(),
        bio: profileForm.bio,
      })
      .eq('id', user.id)
      .select('id, username, phone_number, bio, profile_picture')
      .single();

    if (upErr) {
      setError(upErr.message);
      return;
    }

    if (profileForm.new_password) {
      const { error: pwErr } = await supabase.auth.updateUser({
        password: profileForm.new_password,
      });
      if (pwErr) {
        setError(pwErr.message);
        return;
      }
    }

    setUser((prev) => ({ ...prev, ...data }));
    setProfileForm((prev) => ({ ...prev, current_password: '', new_password: '' }));
    showToast('Profil tersimpan');
  }

  async function handleLogout() {
    await socket.disconnect().catch(() => {});
    if (supabase) await supabase.auth.signOut().catch(() => {});
    setUser(null);
    setActiveConvId(null);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-dot-mint flex items-center justify-center font-bold">
        Memuat EXCHAT...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-dot-cream flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white neo-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-black tracking-tight">WANGCHAT</h1>
            <span className="text-xs font-bold px-2 py-1 rounded bg-emerald-300 border border-neutral-900">
              EXCHAT
            </span>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setAuthMode('login')}
              className={`flex-1 py-2 rounded-xl font-bold neo-btn ${
                authMode === 'login' ? 'bg-amber-300' : 'bg-white'
              }`}
            >
              Login
            </button>
            <button
              onClick={() => setAuthMode('register')}
              className={`flex-1 py-2 rounded-xl font-bold neo-btn ${
                authMode === 'register' ? 'bg-amber-300' : 'bg-white'
              }`}
            >
              Register
            </button>
          </div>
          {error && (
            <div className="bg-rose-200 border-2 border-neutral-900 p-2 rounded-xl text-sm font-semibold">
              {error}
            </div>
          )}
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'login' ? (
              <>
                <input
                  name="email"
                  type="email"
                  placeholder="Email terdaftar"
                  className="w-full neo-card rounded-xl px-3 py-2"
                  required
                />
                <input
                  name="password"
                  type="password"
                  placeholder="Password"
                  className="w-full neo-card rounded-xl px-3 py-2"
                  required
                />
              </>
            ) : (
              <>
                <input
                  name="email"
                  type="email"
                  placeholder="Email aktif"
                  className="w-full neo-card rounded-xl px-3 py-2"
                  required
                />
                <input
                  name="username"
                  placeholder="Username unik (huruf kecil)"
                  className="w-full neo-card rounded-xl px-3 py-2"
                  required
                />
                <input
                  name="phone_number"
                  placeholder="Nomor telepon (opsional)"
                  className="w-full neo-card rounded-xl px-3 py-2"
                />
                <input
                  name="password"
                  type="password"
                  placeholder="Password (min 8 karakter)"
                  className="w-full neo-card rounded-xl px-3 py-2"
                  required
                />
                <input
                  name="confirm_password"
                  type="password"
                  placeholder="Konfirmasi password"
                  className="w-full neo-card rounded-xl px-3 py-2"
                  required
                />
              </>
            )}
            <button
              type="submit"
              className="w-full neo-btn bg-pink-500 text-white py-2.5 rounded-xl font-black"
            >
              {authMode === 'login' ? 'Masuk ke WANGCHAT' : 'Daftar Akun'}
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
  const bgClass =
    tab === 'profile' || tab === 'settings'
      ? 'bg-dot-rose'
      : tab === 'home'
        ? 'bg-dot-cream'
        : 'bg-dot-mint';

  return (
    <div className={`min-h-screen ${bgClass} flex flex-col`}>
      {toast && (
        <div className="fixed top-4 right-4 z-50 bg-amber-300 neo-card px-4 py-2 rounded-xl font-bold text-sm">
          {toast}
        </div>
      )}

      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b-2 border-neutral-900 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="font-black text-xl">WANGCHAT</span>
          <span className="text-xs font-bold px-2 py-0.5 rounded bg-emerald-300 border border-neutral-900">
            @{user.username}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setTab('home')} className="neo-btn bg-amber-200 px-3 py-1 rounded-lg text-xs font-bold">
            Home
          </button>
          <button onClick={() => setTab('chat')} className="neo-btn bg-emerald-300 px-3 py-1 rounded-lg text-xs font-bold">
            Chat
          </button>
          <button onClick={() => setTab('story')} className="neo-btn bg-sky-200 px-3 py-1 rounded-lg text-xs font-bold">
            Story
          </button>
          <button onClick={() => setTab('profile')} className="neo-btn bg-pink-200 px-3 py-1 rounded-lg text-xs font-bold">
            Profile
          </button>
          <button onClick={() => setTab('settings')} className="neo-btn bg-white px-3 py-1 rounded-lg text-xs font-bold">
            Settings
          </button>
          <button onClick={handleLogout} className="neo-btn bg-rose-500 text-white px-3 py-1 rounded-lg text-xs font-bold">
            Logout
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-4 grid grid-cols-1 md:grid-cols-12 gap-4">
        <section className="md:col-span-4 bg-white neo-card rounded-2xl p-4 flex flex-col gap-3">
          <StoryBar
            currentUser={user}
            stories={stories}
            onOpenUpload={() => setShowStoryModal(true)}
            onOpenStory={(group) => setActiveStoryGroup(group)}
          />

          <input
            value={searchQuery}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="Cari username untuk mulai chat..."
            className="w-full neo-card rounded-xl px-3 py-2 text-sm"
          />

          {searchResults.length > 0 && (
            <div className="space-y-1.5 bg-amber-50 p-2 rounded-xl border-2 border-neutral-900">
              {searchResults.map((u) => (
                <div key={u.id} className="flex items-center justify-between text-sm">
                  <span className="font-bold">@{u.username}</span>
                  <button
                    onClick={() => startChatWith(u.id)}
                    className="neo-btn bg-emerald-400 px-2.5 py-1 rounded-lg text-xs font-bold"
                  >
                    Chat
                  </button>
                </div>
              ))}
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
                    <span className="font-bold">pesan:</span> {n.preview}
                  </div>
                ))
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto space-y-2">
            {conversations.length === 0 ? (
              <div className="neo-card rounded-xl p-4 text-center text-sm font-semibold bg-neutral-50">
                Belum ada chat. Cari username di atas untuk memulai.
              </div>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  onClick={() => openConversation(c.id)}
                  className={`w-full text-left p-3 rounded-xl neo-card flex items-center justify-between ${
                    c.id === activeConvId ? 'bg-emerald-200' : 'bg-white'
                  }`}
                >
                  <div>
                    <div className="font-black text-sm flex items-center gap-2">
                      {c.peer_username}
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          c.peer_online ? 'bg-emerald-500' : 'bg-neutral-400'
                        }`}
                      />
                    </div>
                    <div className="text-xs text-neutral-700 truncate max-w-[180px]">
                      {c.last_content || 'Belum ada pesan'}
                    </div>
                  </div>
                  {c.unread_count > 0 && (
                    <span className="bg-pink-500 text-white text-xs font-black px-2 py-0.5 rounded-full border border-neutral-900">
                      {c.unread_count}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </section>

        <section className="md:col-span-8 bg-white neo-card rounded-2xl p-4 flex flex-col min-h-[70vh]">
          {tab === 'profile' || tab === 'settings' ? (
            <form onSubmit={handleProfileSave} className="space-y-3 max-w-md">
              <h2 className="font-black text-lg">
                {tab === 'profile' ? 'Profil Pengguna' : 'Pengaturan Akun'}
              </h2>
              <div className="text-xs font-semibold text-neutral-600">
                Nomor Telepon: {user.phone_number || '-'}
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
              <button className="neo-btn bg-emerald-400 px-4 py-2 rounded-xl font-black">
                Simpan Perubahan
              </button>
            </form>
          ) : !activeConv ? (
            <div className="flex-1 flex items-center justify-center text-center p-6">
              <div>
                <h2 className="font-black text-xl">Pilih percakapan</h2>
                <p className="text-sm text-neutral-600 mt-1">
                  Kirim 1 pesan untuk membuka akses Private Story dua arah secara otomatis.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="pb-3 mb-3 border-b-2 border-neutral-900 flex items-center justify-between">
                <div>
                  <div className="font-black">{activeConv.peer_username}</div>
                  <div className="text-xs text-neutral-600">
                    {activeConv.peer_online
                      ? 'Online'
                      : activeConv.peer_last_seen
                        ? `Terakhir dilihat ${new Date(activeConv.peer_last_seen).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : 'Offline'}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 bg-dot-mint p-3 rounded-xl border-2 border-neutral-900">
                {messages.map((m) => {
                  const mine = m.sender_id === user.id;
                  const url = getStorageUrl(m.media_path);
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[75%] neo-card rounded-2xl px-3.5 py-2 text-sm ${
                          mine ? 'bg-emerald-300' : 'bg-white'
                        }`}
                      >
                        {m.message_type === 'image' && url && (
                          <img src={url} alt={m.media_name || 'img'} className="rounded-lg max-h-60 mb-1" />
                        )}
                        {m.message_type === 'video' && url && (
                          <video src={url} controls className="rounded-lg max-h-60 mb-1" />
                        )}
                        {m.message_type === 'file' && url && (
                          <a href={url} download={m.media_name} className="underline font-bold block mb-1">
                            {m.media_name || 'Unduh file'}
                          </a>
                        )}
                        {m.content && <p>{m.content}</p>}
                        <div className="text-[10px] text-right mt-1 font-bold">
                          {new Date(m.created_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {mine && (m.read_at ? ' ✓✓' : ' ✓')}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {showEmoji && (
                <div className="flex gap-2 mt-2">
                  {EMOJIS.map((em) => (
                    <button key={em} type="button" onClick={() => setText((t) => t + em)} className="text-xl">
                      {em}
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleSendMessage} className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowEmoji((v) => !v)}
                  className="neo-btn bg-amber-200 px-3 py-2 rounded-xl font-bold"
                >
                  😊
                </button>
                <label className="neo-btn bg-white px-3 py-2 rounded-xl font-bold cursor-pointer">
                  📎
                  <input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                </label>
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={file ? `File: ${file.name}` : 'Ketik pesan...'}
                  className="flex-1 neo-card rounded-xl px-3 py-2 text-sm"
                />
                <button type="submit" className="neo-btn bg-emerald-400 px-4 py-2 rounded-xl font-black">
                  Kirim
                </button>
              </form>
            </>
          )}
        </section>
      </main>

      {showStoryModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleUploadStory} className="bg-white neo-card rounded-2xl p-5 w-full max-w-sm space-y-3">
            <h3 className="font-black text-lg">Upload Private Story</h3>
            <input
              type="file"
              accept="image/*,video/*"
              onChange={(e) => setStoryFile(e.target.files?.[0] || null)}
              required
            />
            <input
              value={storyCaption}
              onChange={(e) => setStoryCaption(e.target.value)}
              placeholder="Caption (opsional)"
              className="w-full neo-card rounded-xl px-3 py-2 text-sm"
            />
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setShowStoryModal(false)}
                className="neo-btn bg-white px-3 py-1.5 rounded-xl text-sm font-bold"
              >
                Batal
              </button>
              <button type="submit" className="neo-btn bg-pink-500 text-white px-4 py-1.5 rounded-xl text-sm font-bold">
                Posting
              </button>
            </div>
          </form>
        </div>
      )}

      {activeStoryGroup && (
        <StoryViewer
          group={activeStoryGroup}
          currentUser={user}
          onClose={() => setActiveStoryGroup(null)}
          onDeleteStory={handleDeleteStory}
        />
      )}
    </div>
  );
}
