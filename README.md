# EXCHAT / WANGCHAT — Vercel (Frontend) + Backend Terpisah + Supabase

Arsitektur ini memisahkan:
- **Frontend (`frontend/`)** -> Deploy ke **Vercel** (React + Vite + Tailwind CSS + Socket.IO Client).
- **Backend (`backend/`)** -> Deploy ke server persisten / Node panel / VPS / Render / Railway (Express + Socket.IO + validasi privasi + Supabase Storage privat).
- **Database & Storage (`database/schema.sql` & Supabase)** -> PostgreSQL Supabase + bucket privat `exchat-media`.

## Langkah Setup
1. Buka **Supabase Dashboard** -> **SQL Editor** -> jalankan `database/schema.sql`.
2. Buat bucket privat bernama `exchat-media` di **Supabase Storage** (jangan di-set Public).
3. Salin `.env.example` ke `.env` di root proyek, lalu isi `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, dan `CLIENT_ORIGIN` (URL Vercel Anda).
4. **Backend**:
   ```bash
   cd backend
   npm install
   npm start
   ```
5. **Frontend (Vercel)**:
   - Root Directory / Build Command: `npm --prefix frontend run build`
   - Output Directory: `frontend/dist`
   - Set Environment Variables di Vercel:
     - `VITE_API_URL=https://<url-backend-anda>/api`
     - `VITE_SOCKET_URL=https://<url-backend-anda>`
     - `VITE_SUPABASE_URL=https://<project-ref>.supabase.co`
     - `VITE_SUPABASE_ANON_KEY=<anon-key>`
