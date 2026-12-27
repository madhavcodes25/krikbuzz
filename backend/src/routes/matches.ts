import { Router } from 'express';
import { requireAdmin, requireAuth, type AuthenticatedRequest } from '../auth/middleware.js';
import { pool } from '../db/pool.js';
import { isOverLocked, isValidBucket } from '../domain/cricket.js';
import {
  answerMatchQuestion,
  generateGroundedCommentary,
  moderateChatMessage,
} from '../services/aiService.js';
import {
  getBallsSince,
  getMatchById,
  listMatches,
  simulateNextBall,
  updateBallCommentary,
} from '../services/matchService.js';
import { SlidingWindowRateLimiter } from '../services/rateLimit.js';
import type { MatchWsHub } from '../ws/hub.js';

export function createMatchesRouter(hub: MatchWsHub): Router {
  const router = Router();
  const chatLimiter = new SlidingWindowRateLimiter(5, 10_000);

  router.get('/', async (_req, res) => {
    try {
      const matches = await listMatches();
      res.json({ matches });
    } catch (err) {
      console.error('List matches error:', err);
      res.status(500).json({ error: 'Failed to load matches' });
    }
  });

  router.get('/:id', async (req, res) => {
    try {
      const match = await getMatchById(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      res.json({ match });
    } catch (err) {
      console.error('Get match error:', err);
      res.status(500).json({ error: 'Failed to load match' });
    }
  });

  router.get('/:id/balls', async (req, res) => {
    try {
      const match = await getMatchById(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const sinceRaw = typeof req.query.since === 'string' ? req.query.since : '0';
      if (!/^\d+$/.test(sinceRaw)) {
        res.status(400).json({ error: 'since must be a non-negative integer' });
        return;
      }
      const since = Number.parseInt(sinceRaw, 10);
      const balls = await getBallsSince(req.params.id, since);
      res.json({ balls });
    } catch (err) {
      console.error('Get balls error:', err);
      res.status(500).json({ error: 'Failed to load deliveries' });
    }
  });

  router.get('/:id/predictions', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await pool.query<{
        id: string;
        innings: number;
        over_num: number;
        bucket: string;
        points: number | null;
        created_at: Date;
      }>(
        `SELECT id, innings, over_num, bucket, points, created_at
         FROM predictions
         WHERE match_id = $1 AND user_id = $2
         ORDER BY innings DESC, over_num DESC
         LIMIT 30`,
        [req.params.id, req.user!.sub],
      );

      res.json({
        predictions: result.rows.map((r) => ({
          id: Number(r.id),
          innings: r.innings,
          over: r.over_num,
          bucket: r.bucket,
          points: r.points,
          createdAt: r.created_at.toISOString(),
        })),
      });
    } catch (err) {
      console.error('Get predictions error:', err);
      res.status(500).json({ error: 'Failed to load predictions' });
    }
  });

  router.post('/:id/predictions', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const match = await getMatchById(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const innings = Number(req.body?.innings);
      const over = Number(req.body?.over);
      const bucket = typeof req.body?.bucket === 'string' ? req.body.bucket.trim() : '';

      if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
        res.status(400).json({ error: 'innings must be 1 or 2' });
        return;
      }
      if (!Number.isInteger(over) || over < 1 || over > 20) {
        res.status(400).json({ error: 'over must be an integer between 1 and 20' });
        return;
      }
      if (!isValidBucket(bucket)) {
        res.status(400).json({ error: 'bucket must be "0-5", "6-10", or "11+"' });
        return;
      }

      if (isOverLocked(match.innings, match.legalBalls, innings, over)) {
        res.status(400).json({ error: `Over ${over} (Innings ${innings}) has already started or finished` });
        return;
      }

      const insertRes = await pool.query<{
        id: string;
        innings: number;
        over_num: number;
        bucket: string;
        points: number | null;
      }>(
        `INSERT INTO predictions (match_id, user_id, innings, over_num, bucket)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, innings, over_num, bucket, points`,
        [match.id, req.user!.sub, innings, over, bucket],
      );

      const row = insertRes.rows[0];
      res.status(201).json({
        prediction: {
          id: Number(row.id),
          innings: row.innings,
          over: row.over_num,
          bucket: row.bucket,
          points: row.points,
        },
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr.code === '23505') {
        res.status(409).json({ error: 'Prediction already submitted for this innings and over' });
        return;
      }
      console.error('Create prediction error:', err);
      res.status(500).json({ error: 'Failed to submit prediction' });
    }
  });

  router.get('/:id/leaderboard', async (req, res) => {
    try {
      const match = await getMatchById(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const result = await pool.query<{
        user_id: string;
        name: string;
        score: number;
        predictions_count: number;
      }>(
        `SELECT u.id AS user_id,
                u.name,
                COALESCE(SUM(p.points), 0)::int AS score,
                COUNT(p.id)::int AS predictions_count
         FROM predictions p
         JOIN users u ON u.id = p.user_id
         WHERE p.match_id = $1
         GROUP BY u.id, u.name
         ORDER BY score DESC, predictions_count ASC, u.name ASC
         LIMIT 50`,
        [match.id],
      );

      res.json({
        leaderboard: result.rows.map((r, idx) => ({
          rank: idx + 1,
          userId: r.user_id,
          name: r.name,
          score: r.score,
          predictionsCount: r.predictions_count,
        })),
      });
    } catch (err) {
      console.error('Leaderboard error:', err);
      res.status(500).json({ error: 'Failed to load leaderboard' });
    }
  });

  router.get('/:id/chat', async (req, res) => {
    try {
      const result = await pool.query<{
        id: string;
        user_id: string;
        user_name: string;
        text: string;
        created_at: Date;
      }>(
        `SELECT id, user_id, user_name, text, created_at
         FROM chat_messages
         WHERE match_id = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.params.id],
      );

      res.json({
        messages: result.rows.reverse().map((r) => ({
          id: Number(r.id),
          userId: r.user_id,
          userName: r.user_name,
          text: r.text,
          createdAt: r.created_at.toISOString(),
        })),
      });
    } catch (err) {
      console.error('Get chat error:', err);
      res.status(500).json({ error: 'Failed to load chat' });
    }
  });

  router.post('/:id/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const match = await getMatchById(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 280) {
        res.status(400).json({ error: 'Chat message must be between 1 and 280 characters' });
        return;
      }

      const limit = chatLimiter.check(req.user!.sub);
      if (!limit.allowed) {
        res.status(429).json({
          error: 'Rate limit exceeded: max 5 messages per 10 seconds',
          retryAfterMs: limit.retryAfterMs,
        });
        return;
      }

      const moderation = await moderateChatMessage(text);
      if (moderation.flagged) {
        res.status(422).json({ error: moderation.reason || 'Message rejected by moderation' });
        return;
      }

      const insertRes = await pool.query<{
        id: string;
        user_id: string;
        user_name: string;
        text: string;
        created_at: Date;
      }>(
        `INSERT INTO chat_messages (match_id, user_id, user_name, text)
         VALUES ($1, $2, $3, $4)
         RETURNING id, user_id, user_name, text, created_at`,
        [match.id, req.user!.sub, req.user!.name, text],
      );

      const row = insertRes.rows[0];
      const message = {
        id: Number(row.id),
        userId: row.user_id,
        userName: row.user_name,
        text: row.text,
        createdAt: row.created_at.toISOString(),
      };

      hub.broadcastChat(match.id, message);
      res.status(201).json({ message });
    } catch (err) {
      console.error('Post chat error:', err);
      res.status(500).json({ error: 'Failed to send chat message' });
    }
  });

  router.post('/:id/ask', async (req, res) => {
    try {
      const match = await getMatchById(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question || question.length > 300) {
        res.status(400).json({ error: 'Question must be between 1 and 300 characters' });
        return;
      }

      const answer = await answerMatchQuestion(match.id, question);
      res.json({ answer });
    } catch (err) {
      console.error('Ask match error:', err);
      res.status(500).json({ error: 'Failed to answer question' });
    }
  });

  router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await simulateNextBall(String(req.params.id));
      if (!result) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      hub.broadcastBall(result.match.id, result.ball, result.match);
      void enrichBallCommentary(hub, result.match.id, result.ball);

      res.status(201).json({ ball: result.ball, match: result.match });
    } catch (err) {
      console.error('Admin simulate error:', err);
      res.status(500).json({ error: 'Failed to simulate delivery' });
    }
  });

  return router;
}

export async function enrichBallCommentary(
  hub: MatchWsHub,
  matchId: string,
  ball: Parameters<typeof generateGroundedCommentary>[0],
): Promise<void> {
  try {
    const commentary = await generateGroundedCommentary(ball);
    if (commentary && commentary !== ball.commentary) {
      await updateBallCommentary(matchId, ball.seq, commentary);
      hub.broadcastCommentary(matchId, ball.seq, commentary);
    }
  } catch (err) {
    console.error('Async commentary enrichment failed:', err);
  }
}
