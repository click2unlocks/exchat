import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const bucketName = process.env.SUPABASE_STORAGE_BUCKET || 'exchat-media';

export const supabaseAdmin =
  supabaseUrl && serviceKey
    ? createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

export async function uploadPrivateMedia(objectPath, buffer, contentType) {
  if (!supabaseAdmin) {
    throw new Error('SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi');
  }
  const { error } = await supabaseAdmin.storage
    .from(bucketName)
    .upload(objectPath, buffer, { contentType, upsert: false });
  if (error) throw error;
  return objectPath;
}

export async function createSignedMediaUrl(objectPath, expiresInSeconds = 120) {
  if (!supabaseAdmin) {
    throw new Error('Supabase Storage belum dikonfigurasi');
  }
  const { data, error } = await supabaseAdmin.storage
    .from(bucketName)
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error) throw error;
  return data.signedUrl;
}

export async function deletePrivateMedia(objectPath) {
  if (!supabaseAdmin || !objectPath) return;
  await supabaseAdmin.storage.from(bucketName).remove([objectPath]).catch(() => {});
}
