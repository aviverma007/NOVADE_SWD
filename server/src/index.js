import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { requireAuth, seedAdmin } from './auth.js';
import authRoutes from './routes/auth.js';
import projectRoutes from './routes/projects.js';
import formRoutes from './routes/forms.js';
import libraryRoutes from './routes/library.js';
import adminRoutes from './routes/admin.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));   // signatures are base64 PNGs

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api', requireAuth, projectRoutes);
app.use('/api', requireAuth, formRoutes);
app.use('/api', requireAuth, libraryRoutes);
app.use('/api/admin', requireAuth, adminRoutes);

// serve the built React app (client/dist) from the same port in production
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.expose ? err.message : 'Server error' });
});

const port = Number(process.env.PORT || 5055);
seedAdmin()
  .catch((e) => console.error('Admin seed failed:', e.message))
  .finally(() => app.listen(port, () => console.log(`NOVADE_SWD API on http://localhost:${port}`)));
