import {
  buildSpoilerFreeShareCard,
  computeRatingTier,
  generateDailyPuzzle,
  getPrevUtcDateKey,
  getUtcDateKey,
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

export interface ClearRecord {
  movesUsed: number;
  elapsedSec: number;
  hintsUsed: number;
  streak: number;
  tier: RatingTier;
  solvedAt: string;
}

export interface InitResponse {
  mode: 'devvit' | 'standalone';
  username: string;
  dateKey: string;
  todayKey: string;
  puzzle: LockPuzzle;
  streak: number;
  todayResult: ClearRecord | null;
  leaderboard: LeaderboardEntry[];
  stats: DailyStatsSummary;
}

export interface SubmitClearResponse {
  ok: boolean;
  streak: number;
  tier: RatingTier;
  shareCard: string;
  leaderboard: LeaderboardEntry[];
  stats: DailyStatsSummary;
}

const STORAGE_PREFIX = 'vectorlock:v1';

interface LocalStore {
  streak: number;
  lastSolved: string | null;
  clears: Record<string, ClearRecord>;
}

function loadLocalStore(): LocalStore {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}:store`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalStore>;
      return {
        streak: typeof parsed.streak === 'number' ? parsed.streak : 0,
        lastSolved: typeof parsed.lastSolved === 'string' ? parsed.lastSolved : null,
        clears: parsed.clears && typeof parsed.clears === 'object' ? parsed.clears : {},
      };
    }
  } catch {
    // Ignore storage errors in restricted iframes
  }
  return { streak: 0, lastSolved: null, clears: {} };
}

function saveLocalStore(store: LocalStore): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}:store`, JSON.stringify(store));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function getLocalArchiveClears(): Record<string, ClearRecord> {
  return loadLocalStore().clears;
}

function buildStandaloneStats(dateKey: string, puzzle: LockPuzzle, record: ClearRecord | null): DailyStatsSummary {
  if (!record) {
    return {
      dateKey,
      optimalPar: puzzle.optimalPar,
      totalClears: 0,
      goldClears: 0,
      silverClears: 0,
      bronzeClears: 0,
      totalMovesSum: 0,
      avgMoves: 0,
    };
  }
  return {
    dateKey,
    optimalPar: puzzle.optimalPar,
    totalClears: 1,
    goldClears: record.tier === 'Gold' ? 1 : 0,
    silverClears: record.tier === 'Silver' ? 1 : 0,
    bronzeClears: record.tier === 'Bronze' ? 1 : 0,
    totalMovesSum: record.movesUsed,
    avgMoves: record.movesUsed,
  };
}

function buildStandaloneLeaderboard(record: ClearRecord | null): LeaderboardEntry[] {
  if (!record) return [];
  return [
    {
      username: 'local_player',
      movesUsed: record.movesUsed,
      elapsedSec: record.elapsedSec,
      hintsUsed: record.hintsUsed,
      streak: record.streak,
      tier: record.tier,
    },
  ];
}

function shouldCallDevvitApi(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  if (host.endsWith('github.io')) return false;
  if (host.includes('devvit') || host.includes('reddit') || window.parent !== window) {
    return true;
  }
  if (new URLSearchParams(window.location.search).get('api') === '1') return true;
  return false;
}

export async function fetchDailySession(dateKey?: string): Promise<InitResponse> {
  const todayKey = getUtcDateKey();
  const targetDate = dateKey || todayKey;

  if (shouldCallDevvitApi()) {
    try {
      const res = await fetch(`/api/init?date=${encodeURIComponent(targetDate)}`, {
        headers: { Accept: 'application/json' },
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as InitResponse;
        if (data && data.puzzle && Array.isArray(data.puzzle.dials)) {
          return data;
        }
      }
    } catch {
      // Fallback cleanly to deterministic standalone mode
    }
  }

  const puzzle = generateDailyPuzzle(targetDate);
  const store = loadLocalStore();
  const prevDay = getPrevUtcDateKey(todayKey, 1);
  let activeStreak = store.streak;
  if (store.lastSolved && store.lastSolved !== todayKey && store.lastSolved !== prevDay) {
    activeStreak = 0;
  }
  const existing = store.clears[targetDate] || null;

  return {
    mode: 'standalone',
    username: 'local_player',
    dateKey: targetDate,
    todayKey,
    puzzle,
    streak: activeStreak,
    todayResult: existing,
    leaderboard: buildStandaloneLeaderboard(existing),
    stats: buildStandaloneStats(targetDate, puzzle, existing),
  };
}

export async function submitDailyClear(params: {
  mode: 'devvit' | 'standalone';
  puzzle: LockPuzzle;
  finalNotches: number[];
  alignedHistory: number[];
  movesUsed: number;
  elapsedSec: number;
  hintsUsed: number;
}): Promise<SubmitClearResponse> {
  const { mode, puzzle, finalNotches, alignedHistory, movesUsed, elapsedSec, hintsUsed } = params;

  if (mode === 'devvit' && puzzle.mode === 'daily') {
    try {
      const res = await fetch('/api/submit-clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateKey: puzzle.dateKey,
          finalNotches,
          alignedHistory,
          movesUsed,
          elapsedSec,
          hintsUsed,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as SubmitClearResponse;
        if (data && data.ok) {
          // Mirror clear into local archive cache
          const store = loadLocalStore();
          store.clears[puzzle.dateKey] = {
            movesUsed,
            elapsedSec,
            hintsUsed,
            streak: data.streak,
            tier: data.tier,
            solvedAt: new Date().toISOString(),
          };
          store.streak = data.streak;
          if (puzzle.dateKey === getUtcDateKey()) {
            store.lastSolved = puzzle.dateKey;
          }
          saveLocalStore(store);
          return data;
        }
      }
    } catch {
      // Fall through to local persistence
    }
  }

  const todayKey = getUtcDateKey();
  const store = loadLocalStore();
  const safeMoves = Math.max(puzzle.optimalPar, Math.floor(movesUsed));
  const safeElapsed = Math.max(1, Math.floor(elapsedSec));
  const safeHints = Math.max(0, Math.floor(hintsUsed));
  const tier = computeRatingTier(safeMoves, puzzle.optimalPar, safeHints);

  let streak = store.streak;
  if (puzzle.mode === 'daily') {
    const already = Boolean(store.clears[puzzle.dateKey]);
    if (!already && puzzle.dateKey === todayKey) {
      const prevDay = getPrevUtcDateKey(todayKey, 1);
      streak = store.lastSolved === prevDay ? store.streak + 1 : 1;
      store.streak = streak;
      store.lastSolved = todayKey;
    }
    const record: ClearRecord = {
      movesUsed: safeMoves,
      elapsedSec: safeElapsed,
      hintsUsed: safeHints,
      streak,
      tier,
      solvedAt: new Date().toISOString(),
    };
    const prev = store.clears[puzzle.dateKey];
    if (!prev || record.movesUsed < prev.movesUsed) {
      store.clears[puzzle.dateKey] = record;
    }
    saveLocalStore(store);
  }

  const shareCard = buildSpoilerFreeShareCard({
    puzzle,
    alignedHistory,
    movesUsed: safeMoves,
    elapsedSec: safeElapsed,
    hintsUsed: safeHints,
    streak,
  });

  const stored = puzzle.mode === 'daily' ? store.clears[puzzle.dateKey] || null : null;

  return {
    ok: true,
    streak,
    tier,
    shareCard,
    leaderboard: buildStandaloneLeaderboard(stored),
    stats: buildStandaloneStats(puzzle.dateKey, puzzle, stored),
  };
}

export async function postShareComment(shareCard: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/share-comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shareCard }),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: body.error || 'Unable to post comment outside Reddit' };
  } catch {
    return { ok: false, error: 'Reddit comment posting is active inside Devvit posts' };
  }
}
