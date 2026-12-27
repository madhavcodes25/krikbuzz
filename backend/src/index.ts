import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { pool } from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { authRouter } from './routes/auth.js';
import { createMatchesRouter, enrichBallCommentary } from './routes/matches.js';
import { simulateNextBall } from './services/matchService.js';
import { MatchWsHub } from './ws/hub.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function bootstrap(): Promise<void> {
  await runMigrations();
  await seedDatabase();

  const app = express();
  app.use(cors({ origin: config.frontendUrl ? config.frontendUrl.split(',').map((s) => s.trim()) : true }));
  app.use(express.json({ limit: '100kb' }));

  const server = http.createServer(app);
  const hub = new MatchWsHub(server);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/matches', createMatchesRouter(hub));

  // Serve built frontend from the same origin in production (or whenever dist exists).
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  let simInFlight = false;
  const simTimer = setInterval(() => {
    if (simInFlight) return;
    simInFlight = true;
    void simulateNextBall('demo')
      .then((result) => {
        if (!result) return;
        hub.broadcastBall('demo', result.ball, result.match);
        void enrichBallCommentary(hub, 'demo', result.ball);
      })
      .catch((err) => {
        console.error('Demo simulator tick failed:', err);
      })
      .finally(() => {
        simInFlight = false;
      });
  }, Math.min(config.simulatorIntervalMs, 2900));

  server.listen(config.port, () => {
    console.log(`Krikbuzz Live listening on http://localhost:${config.port}`);
  });

  const shutdown = async () => {
    clearInterval(simTimer);
    hub.close();
    server.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
