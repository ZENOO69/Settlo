# SETTLO Deployment, Backup & Scaling Guide (Render)

## 1. Render Deployment Architecture
SETTLO includes a production Render Blueprint in `render.yaml`:
- **Runtime:** Node.js `>=24.0.0` (`.node-version` pinned to `24.18.0`, uses built-in `node:sqlite`).
- **Build Command:** `npm ci && npm run build` (copies vendor bundles `gsap`, `lucide`, `three` locally into `public/vendor` and compiles minified Tailwind CSS v4 into `public/css/app.css`).
- **Start Command:** `npm start` (`node src/db/migrate.js && node src/server.js`).
- **Health Check:** `GET /healthz` (verifies SQLite connectivity and reports external integration readiness).
- **Instances:** `numInstances: 1` (required while using local persistent SQLite).
- **Persistent Disk:** Mounted at `/var/data` (`5 GB`) storing:
  - `/var/data/settlo.sqlite` (`DATABASE_PATH`)
  - `/var/data/backups` (`BACKUP_DIR`)
  - `/var/data/private_uploads` (`PRIVATE_UPLOAD_DIR`)

## 2. Required Production Environment Variables
Configure in Render Dashboard → Environment:
- `NODE_ENV=production`
- `APP_URL=https://<your-render-domain>.onrender.com`
- `SESSION_SECRET` (32+ random characters; auto-generated via `render.yaml`)
- `ADMIN_EMAIL` & `ADMIN_PASSWORD` (change initial password immediately on first login)
- Optional External Integrations (app degrades safely without fake data if unset):
  - `GOOGLE_MAPS_BROWSER_KEY` & `GOOGLE_MAPS_SERVER_KEY`
  - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (use `rzp_test_*` in staging; set `ALLOW_LIVE_RAZORPAY=true` only after merchant approval)
  - `NVIDIA_API_KEY`, `NVIDIA_MODEL`
  - `RESEND_API_KEY`, `EMAIL_FROM`

## 3. SQLite Backup & Restoration
### Create an Online Backup
```bash
npm run db:backup
```
Also available via Admin Console (`POST /api/admin/backup`). Backups are written safely using `node:sqlite` online `backup()`.

### Restore from Backup
1. Stop the Render web service (or pause traffic).
2. Replace `/var/data/settlo.sqlite` (and remove stale `-wal` / `-shm` files if present) with the chosen `settlo-backup-*.sqlite` file via Render Shell.
3. Restart the service (`npm start`).

## 4. Future Horizontal Scaling Path (PostgreSQL + Redis)
When scaling beyond a single Node instance:
1. Replace `src/db/connection.js` (`node:sqlite`) with a `pg` connection pool and convert `INSERT OR IGNORE` / `ON CONFLICT` / `strftime` SQL clauses in `src/db/migrations/*` and services to PostgreSQL syntax (`INSERT ... ON CONFLICT DO NOTHING`, `NOW()`, `SERIAL` / `BIGINT`).
2. Attach `@socket.io/redis-adapter` to `initSocketServer` in `src/services/socketService.js` so Socket.IO broadcasts propagate across multiple web dynos.
3. Ensure `CLOUDINARY_*` credentials are configured so all public images and private documents live exclusively in cloud object storage rather than local disk.
4. Set `numInstances >= 2` in `render.yaml`.
