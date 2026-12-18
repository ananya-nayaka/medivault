import 'dotenv/config';
import express from 'express';
import { initDatabase } from './db.js';
import { createApiRouter } from './routes.js';

export function createExpressApp(): express.Express {
  initDatabase();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: process.env.VERCEL ? 'vercel-serverless' : 'node-express',
    });
  });

  app.use('/api', createApiRouter());

  // Error handler for multer / API JSON errors
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: err.message || 'Request failed.' });
  });

  return app;
}
