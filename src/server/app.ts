import express from 'express';
import {
  buildSpoilerFreeShareCard,
  computeRatingTier,
  evaluateLockState,
  generateDailyPuzzle,
  getPrevUtcDateKey,
  getUtcDateKey,
  mod6,
  SECTORS,
  type LockPuzzle,
  type RatingTier,
} from '../shared/lockEngine.js';

export interface LeaderboardEntry {
  username: string;
  movesUsed: number;
  elapsedSec: number;
  hintsUsed: number;
  streak: number;
  tier: RatingTier;
}

export interface DailyStatsSummary {
  dateKey: string;
  optimalPar: number;
  totalClears: number;
  goldClears: number;
  silverClears: number;
  bronzeClears: number;
  totalMovesSum: number;
  avgMoves: number;
}

export interface RedisLike {
  get(key: string): Promise<string | undefined | null>;
  set(key: string, value: string): Promise<unknown>;
}

export interface RedditLike {
  getCurrentUser(): Promise<{ username?: string } | null | undefined>;
  setUserFlair(opts: { subredditName: string; username: string; text: string }): Promise<unknown>;
  submitComment(opts: { id: `t1_${string}` | `t3_${string}`; text: string }): Promise<unknown>;
  submitCustomPost(opts: {
    subredditName: string;
    title: string;
    entry: string;
  }): Promise<{ id: string; url?: string }>;
}

export interface ContextLike {
  subredditName?: string;
  postId?: string;
}

export interface ServerDeps {
  redis: RedisLike;
  reddit: RedditLike;
  context: ContextLike;
}

export function isValidDateKey(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw);
}

export function sanitizeNotches(raw: unknown, puzzle: LockPuzzle): number[] | null {
  if (!Array.isArray(raw) || raw.length !== puzzle.dialCount) return null;
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const val = raw[i];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val >= SECTORS) {
      return null;
    }
    out.push(mod6(val));
  }
  return out;
}

export function sanitizeAlignedHistory(raw: unknown, dialCount: number): number[] {
  if (!Array.isArray(raw)) return [0, dialCount];
  const cleaned: number[] = [];
  for (let i = 0; i < Math.min(raw.length, 64); i++) {
    const val = raw[i];
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= dialCount) {
      cleaned.push(val);
    }
  }
  return cleaned.length > 0 ? cleaned : [0, dialCount];
}

function emptyStats(dateKey: string, optimalPar: number): DailyStatsSummary {
  return {
    dateKey,
    optimalPar,
    totalClears: 0,
    goldClears: 0,
    silverClears: 0,
    bronzeClears: 0,
    totalMovesSum: 0,
    avgMoves: 0,
  };
}

export function createApp(deps: ServerDeps) {
  const { redis, reddit, context } = deps;
  const app = express();
  app.use(express.json());

  app.get('/api/init', async (req, res) => {
    try {
      const requestedDate = req.query.date;
      const todayKey = getUtcDateKey();
      const dateKey = isValidDateKey(requestedDate) ? requestedDate : todayKey;
      const puzzle = generateDailyPuzzle(dateKey);
      const user = await reddit.getCurrentUser().catch(() => null);
      const username = user?.username || 'redditor';

      const streakKey = `vectorlock:streak:${username}`;
      const lastSolvedKey = `vectorlock:last_solved:${username}`;
      const solvedKey = `vectorlock:solved:${dateKey}:${username}`;
      const lbKey = `vectorlock:leaderboard:${dateKey}`;
      const statsKey = `vectorlock:stats:${dateKey}`;

      const [streakRaw, lastSolved, solvedRaw, lbRaw, statsRaw] = await Promise.all([
        redis.get(streakKey),
        redis.get(lastSolvedKey),
        redis.get(solvedKey),
        redis.get(lbKey),
        redis.get(statsKey),
      ]);

      const prevDay = getPrevUtcDateKey(todayKey, 1);
      let streak = parseInt(streakRaw || '0', 10) || 0;
      if (lastSolved && lastSolved !== todayKey && lastSolved !== prevDay) {
        streak = 0;
      }

      const leaderboard: LeaderboardEntry[] = lbRaw ? JSON.parse(lbRaw) : [];
      const stats: DailyStatsSummary = statsRaw
        ? JSON.parse(statsRaw)
        : emptyStats(dateKey, puzzle.optimalPar);

      res.json({
        mode: 'devvit',
        username,
        dateKey,
        todayKey,
        puzzle,
        streak,
        todayResult: solvedRaw ? JSON.parse(solvedRaw) : null,
        leaderboard: leaderboard.slice(0, 10),
        stats,
      });
    } catch (err) {
      console.error('GET /api/init error:', err);
      res.status(500).json({ error: 'Failed to initialize VectorLock Daily state' });
    }
  });

  app.get('/api/daily-stats', async (req, res) => {
    try {
      const requestedDate = req.query.date;
      const dateKey = isValidDateKey(requestedDate) ? requestedDate : getUtcDateKey();
      const puzzle = generateDailyPuzzle(dateKey);

      const lbKey = `vectorlock:leaderboard:${dateKey}`;
      const statsKey = `vectorlock:stats:${dateKey}`;

      const [lbRaw, statsRaw] = await Promise.all([redis.get(lbKey), redis.get(statsKey)]);
      const leaderboard: LeaderboardEntry[] = lbRaw ? JSON.parse(lbRaw) : [];
      const stats: DailyStatsSummary = statsRaw
        ? JSON.parse(statsRaw)
        : emptyStats(dateKey, puzzle.optimalPar);

      res.json({
        dateKey,
        puzzleNumber: puzzle.puzzleNumber,
        optimalPar: puzzle.optimalPar,
        stats,
        leaderboard: leaderboard.slice(0, 10),
      });
    } catch (err) {
      console.error('GET /api/daily-stats error:', err);
      res.status(500).json({ error: 'Failed to fetch daily stats' });
    }
  });

  app.post('/api/submit-clear', async (req, res) => {
    try {
      const {
        dateKey: requestedDate,
        finalNotches: rawNotches,
        alignedHistory: rawHistory,
        movesUsed: rawMovesUsed,
        elapsedSec,
        hintsUsed,
      } = req.body as {
        dateKey?: string;
        finalNotches?: unknown;
        alignedHistory?: unknown;
        movesUsed?: number;
        elapsedSec?: number;
        hintsUsed?: number;
      };

      const todayKey = getUtcDateKey();
      const dateKey = isValidDateKey(requestedDate) ? requestedDate : todayKey;
      const puzzle = generateDailyPuzzle(dateKey);
      const finalNotches = sanitizeNotches(rawNotches, puzzle);

      if (!finalNotches) {
        res.status(400).json({ error: 'Invalid vault dial notch payload' });
        return;
      }

      const evalRes = evaluateLockState(puzzle, finalNotches);
      if (!evalRes.isSolved) {
        res.status(400).json({
          error: 'Submitted vault dials are not aligned to 12 oclock master keyway',
          alignedCount: evalRes.alignedCount,
          totalDials: evalRes.totalDials,
        });
        return;
      }

      const user = await reddit.getCurrentUser().catch(() => null);
      const username = user?.username || 'redditor';

      const streakKey = `vectorlock:streak:${username}`;
      const lastSolvedKey = `vectorlock:last_solved:${username}`;
      const solvedKey = `vectorlock:solved:${dateKey}:${username}`;
      const lbKey = `vectorlock:leaderboard:${dateKey}`;
      const statsKey = `vectorlock:stats:${dateKey}`;

      const [alreadySolved, lastSolved, streakRaw, lbRaw, statsRaw] = await Promise.all([
        redis.get(solvedKey),
        redis.get(lastSolvedKey),
        redis.get(streakKey),
        redis.get(lbKey),
        redis.get(statsKey),
      ]);

      let streak = parseInt(streakRaw || '0', 10) || 0;
      if (!alreadySolved && dateKey === todayKey) {
        const prevDay = getPrevUtcDateKey(dateKey, 1);
        streak = lastSolved === prevDay ? streak + 1 : 1;
        await Promise.all([
          redis.set(streakKey, String(streak)),
          redis.set(lastSolvedKey, dateKey),
        ]);
      }

      const movesUsed = Math.max(
        puzzle.optimalPar,
        Math.floor(Number(rawMovesUsed) || puzzle.optimalPar)
      );
      const safeElapsed = Math.max(1, Math.floor(Number(elapsedSec) || 1));
      const safeHints = Math.max(0, Math.floor(Number(hintsUsed) || 0));
      const tier = computeRatingTier(movesUsed, puzzle.optimalPar, safeHints);

      const resultRecord = {
        movesUsed,
        elapsedSec: safeElapsed,
        hintsUsed: safeHints,
        streak,
        tier,
        solvedAt: new Date().toISOString(),
      };

      const stats: DailyStatsSummary = statsRaw
        ? JSON.parse(statsRaw)
        : emptyStats(dateKey, puzzle.optimalPar);

      if (!alreadySolved) {
        await redis.set(solvedKey, JSON.stringify(resultRecord));
        stats.totalClears += 1;
        stats.totalMovesSum += movesUsed;
        stats.avgMoves = Number((stats.totalMovesSum / stats.totalClears).toFixed(2));
        if (tier === 'Gold') stats.goldClears += 1;
        else if (tier === 'Silver') stats.silverClears += 1;
        else stats.bronzeClears += 1;
        await redis.set(statsKey, JSON.stringify(stats));
      }

      const leaderboard: LeaderboardEntry[] = lbRaw ? JSON.parse(lbRaw) : [];
      const existingIdx = leaderboard.findIndex((e) => e.username === username);
      const entry: LeaderboardEntry = {
        username,
        movesUsed,
        elapsedSec: safeElapsed,
        hintsUsed: safeHints,
        streak,
        tier,
      };

      if (existingIdx >= 0) {
        const prev = leaderboard[existingIdx];
        const better =
          entry.movesUsed < prev.movesUsed ||
          (entry.movesUsed === prev.movesUsed && entry.hintsUsed < prev.hintsUsed) ||
          (entry.movesUsed === prev.movesUsed &&
            entry.hintsUsed === prev.hintsUsed &&
            entry.elapsedSec < prev.elapsedSec);
        if (better) {
          leaderboard[existingIdx] = entry;
        }
      } else {
        leaderboard.push(entry);
      }

      leaderboard.sort(
        (a, b) =>
          a.movesUsed - b.movesUsed ||
          a.hintsUsed - b.hintsUsed ||
          a.elapsedSec - b.elapsedSec
      );
      await redis.set(lbKey, JSON.stringify(leaderboard.slice(0, 50)));

      if (context.subredditName && username !== 'redditor') {
        await reddit
          .setUserFlair({
            subredditName: context.subredditName,
            username,
            text: `${streak}d VectorLock Streak`,
          })
          .catch(() => {});
      }

      const alignedHistory = sanitizeAlignedHistory(rawHistory, puzzle.dialCount);
      const shareCard = buildSpoilerFreeShareCard({
        puzzle,
        alignedHistory,
        movesUsed,
        elapsedSec: safeElapsed,
        hintsUsed: safeHints,
        streak,
      });

      res.json({
        ok: true,
        streak,
        tier,
        shareCard,
        leaderboard: leaderboard.slice(0, 10),
        stats,
      });
    } catch (err) {
      console.error('POST /api/submit-clear error:', err);
      res.status(500).json({ error: 'Failed to submit VectorLock clear' });
    }
  });

  app.post('/api/share-comment', async (req, res) => {
    try {
      const { shareCard } = req.body as { shareCard?: string };
      if (!shareCard || !context.postId) {
        res.status(400).json({ error: 'Missing shareCard or postId' });
        return;
      }
      if (!context.postId.startsWith('t1_') && !context.postId.startsWith('t3_')) {
        res.status(400).json({ error: 'Invalid postId prefix' });
        return;
      }
      await reddit.submitComment({
        id: context.postId as `t1_${string}` | `t3_${string}`,
        text: shareCard,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/share-comment error:', err);
      res.status(500).json({ error: 'Failed to post Reddit comment' });
    }
  });

  async function createVectorLockPost() {
    const dateKey = getUtcDateKey();
    const daily = generateDailyPuzzle(dateKey);
    return reddit.submitCustomPost({
      subredditName: context.subredditName || '',
      title: `VectorLock #${daily.puzzleNumber} — Daily Coupled Tumbler-Dial Vault (${dateKey})`,
      entry: 'default',
    });
  }

  app.post('/internal/on-app-install', async (_req, res) => {
    try {
      const post = await createVectorLockPost();
      res.json({ status: 'ok', postId: post.id, url: post.url });
    } catch (err) {
      console.error('POST /internal/on-app-install error:', err);
      res.status(500).json({ error: 'Failed to create VectorLock post on install' });
    }
  });

  app.post('/internal/menu/post-create', async (_req, res) => {
    try {
      const post = await createVectorLockPost();
      const shortId = post.id.replace(/^t3_/, '');
      res.json({
        navigateTo:
          post.url || `https://reddit.com/r/${context.subredditName}/comments/${shortId}`,
      });
    } catch (err) {
      console.error('POST /internal/menu/post-create error:', err);
      res.status(400).json({ status: 'error', message: 'Failed to create post' });
    }
  });

  return app;
}
