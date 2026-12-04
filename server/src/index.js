import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { requireAuth, seedAdmin } from './auth.js';
import { migrate } from './migrate.js';
import { apiCache } from './cache.js';
import authRoutes from './routes/auth.js';
import projectRoutes from './routes/projects.js';
import formRoutes from './routes/forms.js';
import libraryRoutes from './routes/library.js';
import adminRoutes from './routes/admin.js';
import novadeRoutes from './routes/novade.js';
import qualityRoutes from './routes/quality.js';
import { startMailer } from './mail.js';
import accountRoutes from './routes/accounts.js';
import { setupAccounts, accountContext, projectGuard } from './accounts.js';
import { qMain, qOn, MAIN_DB } from './db.js';

const app = express();
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '10mb' }));   // signatures are base64 PNGs

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
// project cover image for the Projects screen (no sign-in needed for this image only)
app.get('/api/public/project-cover/:pid', async (req, res) => {
  try {
    const [acc] = req.query.acc ? await qMain('SELECT db_name FROM nv.accounts WHERE id=@a', { a: Number(req.query.acc) || 0 }) : [];
    const [f] = await qOn(acc?.db_name || MAIN_DB, `SELECT fi.local_path, fi.mime FROM nv.projects p JOIN nv.files fi ON fi.id = p.cover_file_id
                         WHERE p.id=@pid AND fi.local_path IS NOT NULL`, { pid: req.params.pid });
    if (!f || !fs.existsSync(f.local_path)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=86400').type(f.mime || 'image/jpeg').sendFile(f.local_path);
  } catch { res.status(404).end(); }
});
// every other API call: signed-in user, run on the database of the chosen Novade account
app.use('/api', requireAuth, accountContext, projectGuard, apiCache);
app.use('/api', accountRoutes);
app.use('/api', projectRoutes);
app.use('/api', formRoutes);
app.use('/api', libraryRoutes);
app.use('/api', novadeRoutes);
app.use('/api', qualityRoutes);
app.use('/api/admin', adminRoutes);

// serve the built React app (client/dist) from the same port in production
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  // hashed bundles never change: let the browser keep them for a year; index.html is always re-checked
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '365d' }));
  app.use(express.static(dist, { maxAge: 0 }));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, _next) => {
  console.error(new Date().toISOString(), req.method, req.originalUrl, '-', err.message);
  res.status(err.status || 500).json({ error: err.expose ? err.message : `Server error: ${err.message}`.slice(0, 300) });
});

const port = Number(process.env.PORT || 5055);
migrate()
  .catch((e) => console.error('Database upgrade failed:', e.message))
  .then(() => seedAdmin())
  .catch((e) => console.error('Admin seed failed:', e.message))
  .then(() => setupAccounts())
  .catch((e) => console.error('Accounts setup failed:', e.message))
  .finally(() => { startMailer(); app.listen(port, () => console.log(`NOVADE_SWD API on http://localhost:${port}`)); });
