import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { closeDatabase } from './server/db.js';
import { createExpressApp } from './server/app.js';

async function startServer() {
  const app = createExpressApp();
  const PORT = 3000;

  let vite: ViteDevServer | undefined;
  if (process.env.NODE_ENV !== 'production') {
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`MediVault server listening on http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    try {
      await vite?.close();
    } catch {
      // ignore close errors
    }
    httpServer.close(() => {
      closeDatabase();
      process.exit(0);
    });
    setTimeout(() => {
      closeDatabase();
      process.exit(0);
    }, 1500).unref();
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

startServer().catch((err) => {
  console.error('Failed to start MediVault server:', err);
  closeDatabase();
  process.exit(1);
});
