import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createApp,
  isValidDateKey,
  sanitizeAlignedHistory,
  sanitizeNotches,
  type ContextLike,
  type RedditLike,
  type RedisLike,
} from '../src/server/app.js';
import { generateDailyPuzzle, getPrevUtcDateKey, getUtcDateKey } from '../src/shared/lockEngine.js';

function createMockDeps(overrides?: {
  username?: string;
  subredditName?: string;
  postId?: string;
}) {
  const store = new Map<string, string>();
  const flairs: Array<{ subredditName: string; username: string; text: string }> = [];
  const comments: Array<{ id: string; text: string }> = [];
  const posts: Array<{ subredditName: string; title: string; entry: string }> = [];

  let activeUser = overrides?.username ?? 'vault_tester';

  const redis: RedisLike = {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
    },
  };

  const reddit: RedditLike = {
    async getCurrentUser() {
      return { username: activeUser };
    },
    async setUserFlair(opts) {
      flairs.push(opts);
    },
    async submitComment(opts) {
      comments.push(opts);
    },
    async submitCustomPost(opts) {
      posts.push(opts);
      return {
        id: 't3_vl9988',
        url: `https://reddit.com/r/${opts.subredditName}/comments/vl9988`,
      };
    },
  };

  const context: ContextLike = {
    subredditName: overrides?.subredditName ?? 'vectorlock_test',
    postId: overrides?.postId ?? 't3_vl9988',
  };

  return {
    deps: { redis, reddit, context },
    store,
    flairs,
    comments,
    posts,
    setUser(u: string) {
      activeUser = u;
    },
  };
}

let activeServer: http.Server | null = null;

async function startTestServer(app: ReturnType<typeof createApp>): Promise<string> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      activeServer = server;
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(`http://127.0.0.1:${addr.port}`);
      }
    });
  });
}

afterEach(async () => {
  if (activeServer) {
    await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
    activeServer = null;
  }
});

describe('server validation helpers', () => {
  it('validates YYYY-MM-DD date keys strictly', () => {
    expect(isValidDateKey('2026-12-04')).toBe(true);
    expect(isValidDateKey('2026-1-4')).toBe(false);
    expect(isValidDateKey('2026-12-04T00:00:00Z')).toBe(false);
    expect(isValidDateKey(20261204)).toBe(false);
    expect(isValidDateKey(null)).toBe(false);
  });

  it('sanitizes notch arrays against puzzle dial count and sector range', () => {
    const puzzle = generateDailyPuzzle('2026-12-04'); // 5 dials
    expect(sanitizeNotches([0, 0, 0, 0, 0], puzzle)).toEqual([0, 0, 0, 0, 0]);
    expect(sanitizeNotches([0, 1, 2, 3, 5], puzzle)).toEqual([0, 1, 2, 3, 5]);
    expect(sanitizeNotches([0, 0, 0, 0], puzzle)).toBeNull();
    expect(sanitizeNotches([0, 0, 6, 0, 0], puzzle)).toBeNull();
    expect(sanitizeNotches([0, -1, 0, 0, 0], puzzle)).toBeNull();
    expect(sanitizeNotches([0, 1.5, 0, 0, 0], puzzle)).toBeNull();
    expect(sanitizeNotches('00000', puzzle)).toBeNull();
  });

  it('sanitizes alignedHistory safely', () => {
    expect(sanitizeAlignedHistory([1, 2, 4, 5], 5)).toEqual([1, 2, 4, 5]);
    expect(sanitizeAlignedHistory([1, 99, -2, 'bad', 5], 5)).toEqual([1, 5]);
    expect(sanitizeAlignedHistory(null, 4)).toEqual([0, 4]);
  });
});

describe('Devvit Express API endpoints', () => {
  it('GET /api/init initializes daily puzzle, streak, and empty stats', async () => {
    const mock = createMockDeps();
    const baseUrl = await startTestServer(createApp(mock.deps));

    const res = await fetch(`${baseUrl}/api/init?date=2026-12-04`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      mode: string;
      username: string;
      dateKey: string;
      streak: number;
      puzzle: { dialCount: number; optimalPar: number };
      leaderboard: unknown[];
      stats: { totalClears: number };
    };
    expect(body.mode).toBe('devvit');
    expect(body.username).toBe('vault_tester');
    expect(body.dateKey).toBe('2026-12-04');
    expect(body.streak).toBe(0);
    expect(body.puzzle.dialCount).toBe(5);
    expect(body.puzzle.optimalPar).toBeGreaterThanOrEqual(5);
    expect(body.leaderboard).toEqual([]);
    expect(body.stats.totalClears).toBe(0);
  });

  it('GET /api/init preserves streak from yesterday and resets expired streaks', async () => {
    const mock = createMockDeps();
    const today = getUtcDateKey();
    const yesterday = getPrevUtcDateKey(today, 1);
    const threeDaysAgo = getPrevUtcDateKey(today, 3);

    mock.store.set('vectorlock:streak:vault_tester', '5');
    mock.store.set('vectorlock:last_solved:vault_tester', yesterday);
    const baseUrl = await startTestServer(createApp(mock.deps));

    const resKeep = await fetch(`${baseUrl}/api/init`);
    const bodyKeep = (await resKeep.json()) as { streak: number };
    expect(bodyKeep.streak).toBe(5);

    mock.store.set('vectorlock:last_solved:vault_tester', threeDaysAgo);
    const resReset = await fetch(`${baseUrl}/api/init`);
    const bodyReset = (await resReset.json()) as { streak: number };
    expect(bodyReset.streak).toBe(0);
  });

  it('POST /api/submit-clear rejects malformed or unsolved notch payloads', async () => {
    const mock = createMockDeps();
    const baseUrl = await startTestServer(createApp(mock.deps));

    const badShape = await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateKey: '2026-12-04', finalNotches: [0, 0] }),
    });
    expect(badShape.status).toBe(400);

    const unsolved = await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey: '2026-12-04',
        finalNotches: [0, 1, 0, 0, 0],
        movesUsed: 6,
      }),
    });
    expect(unsolved.status).toBe(400);
    const errBody = (await unsolved.json()) as { alignedCount: number };
    expect(errBody.alignedCount).toBe(4);
  });

  it('POST /api/submit-clear records Gold clear, increments consecutive streak, updates flair, and builds share card', async () => {
    const mock = createMockDeps();
    const today = getUtcDateKey();
    const yesterday = getPrevUtcDateKey(today, 1);
    const puzzle = generateDailyPuzzle(today);

    mock.store.set('vectorlock:streak:vault_tester', '2');
    mock.store.set('vectorlock:last_solved:vault_tester', yesterday);

    const baseUrl = await startTestServer(createApp(mock.deps));
    const res = await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey: today,
        finalNotches: new Array(puzzle.dialCount).fill(0),
        alignedHistory: [1, 2, puzzle.dialCount],
        movesUsed: puzzle.optimalPar,
        elapsedSec: 33,
        hintsUsed: 0,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      streak: number;
      tier: string;
      shareCard: string;
      stats: { totalClears: number; goldClears: number; avgMoves: number };
      leaderboard: Array<{ username: string; movesUsed: number; tier: string }>;
    };

    expect(body.ok).toBe(true);
    expect(body.streak).toBe(3);
    expect(body.tier).toBe('Gold');
    expect(body.stats.totalClears).toBe(1);
    expect(body.stats.goldClears).toBe(1);
    expect(body.stats.avgMoves).toBe(puzzle.optimalPar);
    expect(body.leaderboard[0].username).toBe('vault_tester');
    expect(body.shareCard).toContain('Gold');
    expect(body.shareCard).toContain('3d streak');
    expect(mock.flairs).toHaveLength(1);
    expect(mock.flairs[0].text).toBe('3d VectorLock Streak');
  });

  it('POST /api/submit-clear clamps spoofed sub-par moves and ranks multi-player leaderboard deterministically', async () => {
    const mock = createMockDeps({ username: 'alice' });
    const dateKey = '2026-12-04';
    const puzzle = generateDailyPuzzle(dateKey);
    const zeros = new Array(puzzle.dialCount).fill(0);
    const baseUrl = await startTestServer(createApp(mock.deps));

    // Alice solves in optimalPar + 2 moves
    await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey,
        finalNotches: zeros,
        movesUsed: puzzle.optimalPar + 2,
        elapsedSec: 25,
        hintsUsed: 0,
      }),
    });

    // Bob attempts spoofed movesUsed = 1 (clamped to optimalPar) with 1 hint
    mock.setUser('bob');
    await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey,
        finalNotches: zeros,
        movesUsed: 1,
        elapsedSec: 15,
        hintsUsed: 1,
      }),
    });

    // Carol solves cleanly at optimalPar with 0 hints
    mock.setUser('carol');
    const res = await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey,
        finalNotches: zeros,
        movesUsed: puzzle.optimalPar,
        elapsedSec: 40,
        hintsUsed: 0,
      }),
    });

    const body = (await res.json()) as {
      leaderboard: Array<{ username: string; movesUsed: number; hintsUsed: number }>;
      stats: { totalClears: number; goldClears: number; silverClears: number };
    };

    expect(body.leaderboard.map((e) => e.username)).toEqual(['carol', 'bob', 'alice']);
    expect(body.leaderboard[1].movesUsed).toBe(puzzle.optimalPar);
    expect(body.stats.totalClears).toBe(3);
    expect(body.stats.goldClears).toBe(1);
    expect(body.stats.silverClears).toBe(2);

    // GET /api/daily-stats matches
    const statsRes = await fetch(`${baseUrl}/api/daily-stats?date=${dateKey}`);
    expect(statsRes.status).toBe(200);
    const statsBody = (await statsRes.json()) as {
      dateKey: string;
      stats: { totalClears: number };
      leaderboard: Array<{ username: string }>;
    };
    expect(statsBody.dateKey).toBe(dateKey);
    expect(statsBody.stats.totalClears).toBe(3);
    expect(statsBody.leaderboard[0].username).toBe('carol');
  });

  it('POST /api/submit-clear avoids double counting stats on replay while upgrading leaderboard score', async () => {
    const mock = createMockDeps({ username: 'replayer' });
    const dateKey = '2026-12-03';
    const puzzle = generateDailyPuzzle(dateKey);
    const zeros = new Array(puzzle.dialCount).fill(0);
    const baseUrl = await startTestServer(createApp(mock.deps));

    await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey,
        finalNotches: zeros,
        movesUsed: puzzle.optimalPar + 4,
        elapsedSec: 80,
        hintsUsed: 1,
      }),
    });

    const res2 = await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey,
        finalNotches: zeros,
        movesUsed: puzzle.optimalPar,
        elapsedSec: 28,
        hintsUsed: 0,
      }),
    });

    const body2 = (await res2.json()) as {
      stats: { totalClears: number };
      leaderboard: Array<{ movesUsed: number; tier: string }>;
    };
    expect(body2.stats.totalClears).toBe(1);
    expect(body2.leaderboard).toHaveLength(1);
    expect(body2.leaderboard[0].movesUsed).toBe(puzzle.optimalPar);
    expect(body2.leaderboard[0].tier).toBe('Gold');
  });

  it('POST /api/share-comment validates postId and submits Reddit comment', async () => {
    const mock = createMockDeps({ postId: 't3_vl9988' });
    const baseUrl = await startTestServer(createApp(mock.deps));

    const missingCard = await fetch(`${baseUrl}/api/share-comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(missingCard.status).toBe(400);

    const okRes = await fetch(`${baseUrl}/api/share-comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shareCard: 'VectorLock Daily #338 — Gold' }),
    });
    expect(okRes.status).toBe(200);
    expect(mock.comments).toEqual([
      { id: 't3_vl9988', text: 'VectorLock Daily #338 — Gold' },
    ]);
  });

  it('POST /api/share-comment rejects invalid postId prefix', async () => {
    const mock = createMockDeps({ postId: 'invalid_post_id' });
    const baseUrl = await startTestServer(createApp(mock.deps));

    const badPrefix = await fetch(`${baseUrl}/api/share-comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shareCard: 'VectorLock test' }),
    });
    expect(badPrefix.status).toBe(400);
  });

  it('handles /internal/on-app-install and /internal/menu/post-create endpoints', async () => {
    const mock = createMockDeps({ subredditName: 'daily_vaults' });
    const baseUrl = await startTestServer(createApp(mock.deps));

    const installRes = await fetch(`${baseUrl}/internal/on-app-install`, {
      method: 'POST',
    });
    expect(installRes.status).toBe(200);
    const installBody = (await installRes.json()) as { status: string; postId: string };
    expect(installBody.status).toBe('ok');
    expect(installBody.postId).toBe('t3_vl9988');

    const menuRes = await fetch(`${baseUrl}/internal/menu/post-create`, {
      method: 'POST',
    });
    expect(menuRes.status).toBe(200);
    const menuBody = (await menuRes.json()) as { navigateTo: string };
    expect(menuBody.navigateTo).toContain('/r/daily_vaults/comments/vl9988');
    expect(mock.posts).toHaveLength(2);
    expect(mock.posts[0].title).toContain('VectorLock #');
  });

  it('GET /api/init falls back to redditor username when Reddit getCurrentUser rejects', async () => {
    const mock = createMockDeps();
    mock.deps.reddit.getCurrentUser = async () => {
      throw new Error('anonymous context');
    };
    const baseUrl = await startTestServer(createApp(mock.deps));

    const res = await fetch(`${baseUrl}/api/init?date=2026-12-04`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { username: string };
    expect(body.username).toBe('redditor');
  });

  it('POST /api/submit-clear records Bronze tier on high move count and does not modify today streak for archive dates', async () => {
    const mock = createMockDeps({ username: 'archivist' });
    const today = getUtcDateKey();
    const archiveDate = getPrevUtcDateKey(today, 3);
    const archivePuzzle = generateDailyPuzzle(archiveDate);
    mock.store.set('vectorlock:streak:archivist', '4');
    mock.store.set('vectorlock:last_solved:archivist', today);

    const baseUrl = await startTestServer(createApp(mock.deps));
    const res = await fetch(`${baseUrl}/api/submit-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateKey: archiveDate,
        finalNotches: new Array(archivePuzzle.dialCount).fill(0),
        movesUsed: archivePuzzle.optimalPar + 6,
        elapsedSec: 95,
        hintsUsed: 2,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      tier: string;
      streak: number;
      stats: { bronzeClears: number };
    };
    expect(body.tier).toBe('Bronze');
    expect(body.streak).toBe(4);
    expect(body.stats.bronzeClears).toBe(1);
  });

  it('GET /api/daily-stats falls back to UTC today when date query is invalid', async () => {
    const mock = createMockDeps();
    const baseUrl = await startTestServer(createApp(mock.deps));

    const res = await fetch(`${baseUrl}/api/daily-stats?date=not-a-date`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { dateKey: string; optimalPar: number };
    expect(body.dateKey).toBe(getUtcDateKey());
    expect(body.optimalPar).toBeGreaterThanOrEqual(4);
  });
});
