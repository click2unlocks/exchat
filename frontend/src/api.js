import { supabase } from './lib/supabase';

export async function apiRequest(path, options = {}) {
  const body =
    typeof options.body === 'string'
      ? JSON.parse(options.body)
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
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error) throw new Error(error.message);
    return { user };
  }

  throw new Error(`Endpoint ${path} belum dimigrasikan ke Supabase`);
}

export const mediaUrl = (type, id) => {
  if (!id) return '';
  if (id.startsWith('http')) return id;
  const { data } = supabase.storage.from(type).getPublicUrl(id);
  return data.publicUrl;
};
