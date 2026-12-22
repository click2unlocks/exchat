import { useEffect, useState } from 'react';
import { apiRequest, mediaUrl } from './api';
import { socket } from './socket';
import { supabase } from './supabaseClient';
import StoryBar from './components/StoryBar';
import StoryViewer from './components/StoryViewer';

const EMOJIS = ['😀', '😂', '🔥', '❤️', '👍', '🙏', '✨', '😎'];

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
  const [profileForm, setProfileForm] = useState({ username: '', bio: '', current_password: '', new_password: '' });

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  async function refreshAll() {
    const [convRes, storyRes, notifRes] = await Promise.all([
      apiRequest('/conversations'),
      apiRequest('/stories/feed'),
      apiRequest('/notifications'),
    ]);
    setConversations(convRes.conversations || []);
    setStories(storyRes.stories || []);
    setNotifications(notifRes.notifications || []);
  }

  useEffect(() => {
    async function bootstrapAuth() {
      try {
        if (supabase) {
          const { data } = await supabase.auth.getSession();
          const token = data?.session?.access_token;
          if (token) {
            const linked = await apiRequest('/auth/supabase-google', {
              method: 'POST',
              body: JSON.stringify({ access_token: token }),
            });
            setUser(linked.user);
            setProfileForm({
              username: linked.user.username,
              bio: linked.user.bio || '',
              current_password: '',
              new_password: '',
            });
            return;
          }
        }
        const res = await apiRequest('/auth/me');
        setUser(res.user);
        setProfileForm({
          username: res.user.username,
          bio: res.user.bio || '',
          current_password: '',
          new_password: '',
        });
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    }
    bootstrapAuth();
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
    refreshAll().catch(() => {});
    socket.connect();

    const onNewMessage = ({ message, notification }) => {
      if (notification) {
        setNotifications((prev) => [notification, ...prev]);
        showToast(`Pesan baru dari ${notification.actor_username || 'pengguna'}`);
      }
      if (message.conversation_id === activeConvId) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
        socket.emit('message:read', { conversationId: activeConvId });
      }
      apiRequest('/conversations').then((r) => setConversations(r.conversations || [])).catch(() => {});
    };

    const onReadAck = ({ conversationId, readAt }) => {
      if (conversationId === activeConvId) {
        setMessages((prev) => prev.map((m) => (m.sender_id === user.id ? { ...m, read_at: readAt } : m)));
      }
    };

    const onPresence = ({ user_id, is_online, last_seen }) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.peer_id === user_id ? { ...c, peer_online: is_online, peer_last_seen: last_seen || c.peer_last_seen } : c
        )
      );
    };

    const onNewStory = ({ notification }) => {
      if (notification) {
        setNotifications((prev) => [notification, ...prev]);
        showToast(`Story baru dari ${notification.actor_username || 'teman chat'}`);
      }
      apiRequest('/stories/feed').then((r) => setStories(r.stories || [])).catch(() => {});
    };

    socket.on('message:new', onNewMessage);
    socket.on('message:read_ack', onReadAck);
    socket.on('presence:update', onPresence);
    socket.on('story:new', onNewStory);

    return () => {
      socket.off('message:new', onNewMessage);
      socket.off('message:read_ack', onReadAck);
      socket.off('presence:update', onPresence);
      socket.off('story:new', onNewStory);
      socket.disconnect();
    };
  }, [user, activeConvId]);

  async function openConversation(convId) {
    setActiveConvId(convId);
    setTab('chat');
    socket.emit('conversation:join', convId);
    const res = await apiRequest(`/conversations/${convId}/messages`);
    setMessages(res.messages || []);
    socket.emit('message:read', { conversationId: convId });
    const convs = await apiRequest('/conversations');
    setConversations(convs.conversations || []);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setError('');
    const fd = new FormData(e.currentTarget);
    const payload = Object.fromEntries(fd.entries());
    try {
      const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register';
      const res = await apiRequest(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      setUser(res.user);
      setProfileForm({ username: res.user.username, bio: res.user.bio || '', current_password: '', new_password: '' });
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSearch(q) {
    setSearchQuery(q);
    if (!q.trim()) return setSearchResults([]);
    const res = await apiRequest(`/users/search?q=${encodeURIComponent(q)}`);
    setSearchResults(res.users || []);
  }

  async function startChatWith(targetUserId) {
    const res = await apiRequest('/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ target_user_id: targetUserId }),
    });
    setSearchQuery('');
    setSearchResults([]);
    await openConversation(res.conversation_id);
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    if (!activeConvId || (!text.trim() && !file)) return;
    const fd = new FormData();
    if (text.trim()) fd.append('content', text.trim());
    if (file) fd.append('media', file);
    const res = await apiRequest(`/conversations/${activeConvId}/messages`, { method: 'POST', body: fd });
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    setText('');
    setFile(null);
    await refreshAll();
  }

  async function handleUploadStory(e) {
    e.preventDefault();
    if (!storyFile) return;
    const fd = new FormData();
    fd.append('media', storyFile);
    fd.append('caption', storyCaption);
    await apiRequest('/stories', { method: 'POST', body: fd });
    setStoryFile(null);
    setStoryCaption('');
    setShowStoryModal(false);
    await refreshAll();
    showToast('Story diposting (aktif 24 jam)');
  }

  async function handleDeleteStory(storyId) {
    await apiRequest(`/stories/${storyId}`, { method: 'DELETE' });
    setActiveStoryGroup(null);
    await refreshAll();
  }

  async function handleProfileSave(e) {
    e.preventDefault();
    const res = await apiRequest('/users/profile', { method: 'PATCH', body: JSON.stringify(profileForm) });
    setUser(res.user);
    showToast('Profil tersimpan');
  }

  async function handleLogout() {
    if (supabase) await supabase.auth.signOut().catch(() => {});
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setActiveConvId(null);
  }

  if (loading) return <div className="min-h-screen bg-dot-mint flex items-center justify-center font-bold">Memuat EXCHAT...</div>;

  if (!user) {
    return (
      <div className="min-h-screen bg-dot-cream flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white neo-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-black tracking-tight">WANGCHAT</h1>
            <span className="text-xs font-bold px-2 py-1 rounded bg-emerald-300 border border-neutral-900">EXCHAT</span>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setAuthMode('login')} className={`flex-1 py-2 rounded-xl font-bold neo-btn ${authMode === 'login' ? 'bg-amber-300' : 'bg-white'}`}>Login</button>
            <button onClick={() => setAuthMode('register')} className={`flex-1 py-2 rounded-xl font-bold neo-btn ${authMode === 'register' ? 'bg-amber-300' : 'bg-white'}`}>Register</button>
          </div>
          {error && <div className="bg-rose-200 border-2 border-neutral-900 p-2 rounded-xl text-sm font-semibold">{error}</div>}
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'login' ? (
              <>
                <input name="identifier" placeholder="Username atau nomor telepon" className="w-full neo-card rounded-xl px-3 py-2" required />
                <input name="password" type="password" placeholder="Password" className="w-full neo-card rounded-xl px-3 py-2" required />
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" name="remember_me" value="true" defaultChecked /> Remember Me
                </label>
              </>
            ) : (
              <>
                <input name="username" placeholder="Username unik (huruf kecil)" className="w-full neo-card rounded-xl px-3 py-2" required />
                <input name="phone_number" placeholder="Nomor telepon (unik)" className="w-full neo-card rounded-xl px-3 py-2" required />
                <input name="password" type="password" placeholder="Password (min 8 karakter)" className="w-full neo-card rounded-xl px-3 py-2" required />
                <input name="confirm_password" type="password" placeholder="Konfirmasi password" className="w-full neo-card rounded-xl px-3 py-2" required />
              </>
            )}
            <button type="submit" className="w-full neo-btn bg-pink-500 text-white py-2.5 rounded-xl font-black">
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
  const bgClass = tab === 'profile' || tab === 'settings' ? 'bg-dot-rose' : tab === 'home' ? 'bg-dot-cream' : 'bg-dot-mint';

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
          <span className="text-xs font-bold px-2 py-0.5 rounded bg-emerald-300 border border-neutral-900">@{user.username}</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setTab('home')} className="neo-btn bg-amber-200 px-3 py-1 rounded-lg text-xs font-bold">Home</button>
          <button onClick={() => setTab('chat')} className="neo-btn bg-emerald-300 px-3 py-1 rounded-lg text-xs font-bold">Chat</button>
          <button onClick={() => setTab('story')} className="neo-btn bg-sky-200 px-3 py-1 rounded-lg text-xs font-bold">Story</button>
          <button onClick={() => setTab('profile')} className="neo-btn bg-pink-200 px-3 py-1 rounded-lg text-xs font-bold">Profile</button>
          <button onClick={() => setTab('settings')} className="neo-btn bg-white px-3 py-1 rounded-lg text-xs font-bold">Settings</button>
          <button onClick={handleLogout} className="neo-btn bg-rose-500 text-white px-3 py-1 rounded-lg text-xs font-bold">Logout</button>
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
                  <button onClick={() => startChatWith(u.id)} className="neo-btn bg-emerald-400 px-2.5 py-1 rounded-lg text-xs font-bold">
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
                    <span className="font-bold">@{n.actor_username || 'sistem'}:</span> {n.preview}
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
                      <span className={`w-2.5 h-2.5 rounded-full ${c.peer_online ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                    </div>
                    <div className="text-xs text-neutral-700 truncate max-w-[180px]">{c.last_content || 'Belum ada pesan'}</div>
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
              <h2 className="font-black text-lg">{tab === 'profile' ? 'Profil Pengguna' : 'Pengaturan Akun'}</h2>
              <div className="text-xs font-semibold text-neutral-600">Nomor Telepon: {user.phone_number || '-'}</div>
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
                value={profileForm.current_password}
                onChange={(e) => setProfileForm({ ...profileForm, current_password: e.target.value })}
                className="w-full neo-card rounded-xl px-3 py-2"
                placeholder="Password saat ini (jika ingin ganti)"
              />
              <input
                type="password"
                value={profileForm.new_password}
                onChange={(e) => setProfileForm({ ...profileForm, new_password: e.target.value })}
                className="w-full neo-card rounded-xl px-3 py-2"
                placeholder="Password baru"
              />
              <button className="neo-btn bg-emerald-400 px-4 py-2 rounded-xl font-black">Simpan Perubahan</button>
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
                      : `Terakhir dilihat ${new Date(activeConv.peer_last_seen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 bg-dot-mint p-3 rounded-xl border-2 border-neutral-900">
                {messages.map((m) => {
                  const mine = m.sender_id === user.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[75%] neo-card rounded-2xl px-3.5 py-2 text-sm ${mine ? 'bg-emerald-300' : 'bg-white'}`}>
                        {m.message_type === 'image' && (
                          <img src={mediaUrl('messages', m.id)} alt={m.media_name || 'img'} className="rounded-lg max-h-60 mb-1" />
                        )}
                        {m.message_type === 'video' && (
                          <video src={mediaUrl('messages', m.id)} controls className="rounded-lg max-h-60 mb-1" />
                        )}
                        {m.message_type === 'file' && (
                          <a href={mediaUrl('messages', m.id)} download={m.media_name} className="underline font-bold block mb-1">
                            {m.media_name || 'Unduh file'}
                          </a>
                        )}
                        {m.content && <p>{m.content}</p>}
                        <div className="text-[10px] text-right mt-1 font-bold">
                          {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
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
                <button type="button" onClick={() => setShowEmoji((v) => !v)} className="neo-btn bg-amber-200 px-3 py-2 rounded-xl font-bold">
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
            <input type="file" accept="image/*,video/*" onChange={(e) => setStoryFile(e.target.files?.[0] || null)} required />
            <input
              value={storyCaption}
              onChange={(e) => setStoryCaption(e.target.value)}
              placeholder="Caption (opsional)"
              className="w-full neo-card rounded-xl px-3 py-2 text-sm"
            />
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setShowStoryModal(false)} className="neo-btn bg-white px-3 py-1.5 rounded-xl text-sm font-bold">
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
