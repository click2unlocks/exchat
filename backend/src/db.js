import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config({ path: '../.env' });

const isSupabasePooler = (process.env.DATABASE_URL || '').includes('supabase');

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isSupabasePooler ? { rejectUnauthorized: false } : undefined,
});
