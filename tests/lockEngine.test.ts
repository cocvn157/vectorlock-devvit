import { describe, expect, it } from 'vitest';
import {
  applyMove,
  buildSpoilerFreeShareCard,
  computeRatingTier,
  decodeNotches,
  encodeNotches,
  evaluateLockState,
  fnv1a32,
  formatDuration,
  generateDailyPuzzle,
  generatePracticePuzzle,
  getArchiveDateKeys,
  getOptimalHint,
  getPrevUtcDateKey,
  getPuzzleNumber,
  getTierForDate,
  getUtcDateKey,
  isDialUnlocked,
  mod6,
  mulberry32,
  previewMoveDeltas,
  solveLockBfs,
  type DialSpec,
} from '../src/shared/lockEngine.js';

describe('lockEngine — math, PRNG, and UTC calendar helpers', () => {
  it('wraps mod6 accurately across negative, zero, and positive integers', () => {
    expect(mod6(0)).toBe(0);
    expect(mod6(5)).toBe(5);
    expect(mod6(6)).toBe(0);
    expect(mod6(-1)).toBe(5);
    expect(mod6(-6)).toBe(0);
    expect(mod6(-13)).toBe(5);
    expect(mod6(19)).toBe(1);
  });

  it('produces deterministic 32-bit unsigned FNV-1a hashes', () => {
    const a = fnv1a32('vectorlock:2026-12-04');
    const b = fnv1a32('vectorlock:2026-12-04');
    const c = fnv1a32('vectorlock:2026-12-05');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(2 ** 32);
  });

  it('produces deterministic Mulberry32 values strictly in [0, 1)', () => {
    const r1 = mulberry32(123456);
    const r2 = mulberry32(123456);
    for (let i = 0; i < 200; i++) {
      const v1 = r1();
      const v2 = r2();
      expect(v1).toBe(v2);
      expect(v1).toBeGreaterThanOrEqual(0);
      expect(v1).toBeLessThan(1);
    }
  });

  it('formats UTC date keys accurately', () => {
    expect(getUtcDateKey(new Date('2026-12-04T23:59:59Z'))).toBe('2026-12-04');
    expect(getUtcDateKey(new Date('2026-01-01T00:00:00Z'))).toBe('2026-01-01');
  });

  it('computes previous UTC dates across month, year, and leap-day boundaries', () => {
    expect(getPrevUtcDateKey('2026-01-01', 1)).toBe('2025-12-31');
    expect(getPrevUtcDateKey('2024-03-01', 1)).toBe('2024-02-29');
    expect(getPrevUtcDateKey('2026-12-04', 6)).toBe('2026-11-28');
  });

  it('returns 7 descending UTC archive dates', () => {
    const keys = getArchiveDateKeys('2026-12-04', 7);
    expect(keys).toEqual([
      '2026-12-04',
      '2026-12-03',
      '2026-12-02',
      '2026-12-01',
      '2026-11-30',
      '2026-11-29',
      '2026-11-28',
    ]);
  });

  it('computes 1-based puzzle numbers from epoch 2026-01-01', () => {
    expect(getPuzzleNumber('2026-01-01')).toBe(1);
    expect(getPuzzleNumber('2026-01-02')).toBe(2);
    expect(getPuzzleNumber('2026-12-04')).toBe(338);
    expect(getPuzzleNumber('2025-12-01')).toBe(1);
  });

  it('maps UTC weekday schedule to Standard, Precision, and Master tiers', () => {
    // 2026-11-30 is Monday, 2026-12-06 is Sunday
    expect(getTierForDate('2026-11-30')).toBe('Standard'); // Mon
    expect(getTierForDate('2026-12-01')).toBe('Standard'); // Tue
    expect(getTierForDate('2026-12-02')).toBe('Standard'); // Wed
    expect(getTierForDate('2026-12-03')).toBe('Precision'); // Thu
    expect(getTierForDate('2026-12-04')).toBe('Precision'); // Fri
    expect(getTierForDate('2026-12-05')).toBe('Precision'); // Sat
    expect(getTierForDate('2026-12-06')).toBe('Master'); // Sun
  });

  it('roundtrips encodeNotches and decodeNotches for 4-dial and 5-dial states', () => {
    const samples4 = [
      [0, 0, 0, 0],
      [5, 4, 3, 2],
      [1, 0, 5, 3],
    ];
    for (const s of samples4) {
      expect(decodeNotches(encodeNotches(s), 4)).toEqual(s);
    }
    const samples5 = [
      [0, 0, 0, 0, 0],
      [5, 5, 5, 5, 5],
      [2, 4, 1, 0, 3],
    ];
    for (const s of samples5) {
      expect(decodeNotches(encodeNotches(s), 5)).toEqual(s);
    }
  });
});

describe('lockEngine — coupling rules, interlock gates, and state evaluation', () => {
  const sampleDials: DialSpec[] = [
    {
      id: 0,
      code: 'D1',
      label: 'Input Ring',
      couplings: [{ target: 1, ratio: 1 }],
      lockGate: null,
    },
    {
      id: 1,
      code: 'D2',
      label: 'Transfer Spur',
      couplings: [
        { target: 2, ratio: -1 },
        { target: 3, ratio: 1 },
      ],
      lockGate: null,
    },
    {
      id: 2,
      code: 'D3',
      label: 'Phase Idler',
      couplings: [{ target: 0, ratio: -1 }],
      lockGate: null,
    },
    {
      id: 3,
      code: 'D4',
      label: 'Vault Core',
      couplings: [{ target: 2, ratio: 1 }],
      lockGate: 0,
    },
  ];

  it('checks interlock gate unlock state properly', () => {
    expect(isDialUnlocked(sampleDials, [1, 2, 3, 4], 0)).toBe(true);
    expect(isDialUnlocked(sampleDials, [1, 2, 3, 4], 3)).toBe(false);
    expect(isDialUnlocked(sampleDials, [0, 2, 3, 4], 3)).toBe(true);
    expect(isDialUnlocked(sampleDials, [0, 2, 3, 4], 99)).toBe(false);
  });

  it('blocks previewMoveDeltas and applyMove on gate-locked dials', () => {
    expect(previewMoveDeltas(sampleDials, [2, 1, 1, 1], { dial: 3, dir: 1 })).toBeNull();
    expect(applyMove(sampleDials, [2, 1, 1, 1], { dial: 3, dir: -1 })).toBeNull();
  });

  it('rejects out-of-range dials and invalid directions', () => {
    expect(previewMoveDeltas(sampleDials, [0, 0, 0, 0], { dial: -1, dir: 1 })).toBeNull();
    expect(previewMoveDeltas(sampleDials, [0, 0, 0, 0], { dial: 4, dir: 1 })).toBeNull();
    expect(
      previewMoveDeltas(sampleDials, [0, 0, 0, 0], { dial: 0, dir: 2 as 1 })
    ).toBeNull();
  });

  it('applies co-rotating (+1) and counter-rotating (-1) couplings accurately with mod6 wrap', () => {
    const start = [5, 0, 0, 5];
    const nextCw = applyMove(sampleDials, start, { dial: 1, dir: 1 });
    // D2 (+1 -> 1), D3 (-1 -> 5), D4 (+1 -> 0)
    expect(nextCw).toEqual([5, 1, 5, 0]);
    // Input array must remain unmutated
    expect(start).toEqual([5, 0, 0, 5]);

    const nextCcw = applyMove(sampleDials, start, { dial: 1, dir: -1 });
    // D2 (-1 -> 5), D3 (+1 -> 1), D4 (-1 -> 4)
    expect(nextCcw).toEqual([5, 5, 1, 4]);
  });

  it('executes gated dial once its gate dial reaches 0 and reverses identically', () => {
    const start = [0, 3, 5, 2];
    const stepped = applyMove(sampleDials, start, { dial: 3, dir: 1 });
    expect(stepped).toEqual([0, 3, 0, 3]);
    const reversed = applyMove(sampleDials, stepped!, { dial: 3, dir: -1 });
    expect(reversed).toEqual(start);
  });

  it('evaluates solved state, aligned count, locked indices, and angular distance sum', () => {
    const evalLocked = evaluateLockState({ dials: sampleDials, dialCount: 4 }, [2, 0, 5, 3]);
    expect(evalLocked.isSolved).toBe(false);
    expect(evalLocked.alignedCount).toBe(1);
    expect(evalLocked.lockedDialIndices).toEqual([3]);
    // distances: 2->2, 0->0, 5->1, 3->3 => sum = 6
    expect(evalLocked.notchDistanceSum).toBe(6);

    const evalSolved = evaluateLockState({ dials: sampleDials, dialCount: 4 }, [0, 0, 0, 0]);
    expect(evalSolved.isSolved).toBe(true);
    expect(evalSolved.alignedCount).toBe(4);
    expect(evalSolved.lockedDialIndices).toEqual([]);
    expect(evalSolved.notchDistanceSum).toBe(0);
  });
});

describe('lockEngine — deterministic generation, exact BFS solver, and hints', () => {
  it('generates identical daily puzzles deterministically for the same UTC date', () => {
    const p1 = generateDailyPuzzle('2026-12-04');
    const p2 = generateDailyPuzzle('2026-12-04');
    expect(p1).toEqual(p2);
  });

  it('generates distinct daily puzzles for consecutive UTC dates', () => {
    const p1 = generateDailyPuzzle('2026-12-04');
    const p2 = generateDailyPuzzle('2026-12-05');
    expect(p1.id).not.toBe(p2.id);
    expect(p1.puzzleNumber + 1).toBe(p2.puzzleNumber);
    expect(
      p1.initialNotches.join(',') !== p2.initialNotches.join(',') ||
        JSON.stringify(p1.dials) !== JSON.stringify(p2.dials)
    ).toBe(true);
  });

  const testDates = Array.from({ length: 21 }, (_, idx) =>
    getPrevUtcDateKey('2026-12-14', idx)
  );

  for (const dateKey of testDates) {
    it(`verifies exact BFS par, reversibility, and gate engagement for daily ${dateKey}`, () => {
      const puzzle = generateDailyPuzzle(dateKey);
      expect(puzzle.optimalPar).toBeGreaterThanOrEqual(4);
      expect(puzzle.optimalPar).toBeLessThanOrEqual(9);
      expect(puzzle.optimalSampleMoves).toHaveLength(puzzle.optimalPar);

      // Reversibility invariant: no dial drives its own lockGate
      for (const dial of puzzle.dials) {
        if (dial.lockGate !== null) {
          expect(dial.lockGate).not.toBe(dial.id);
          expect(dial.couplings.some((c) => c.target === dial.lockGate)).toBe(false);
          // All gated dials start locked
          expect(puzzle.initialNotches[dial.lockGate]).not.toBe(0);
        }
      }

      // Verify BFS exact shortest path matches optimalPar
      const bfsSolution = solveLockBfs(puzzle.dials, puzzle.initialNotches);
      expect(bfsSolution).not.toBeNull();
      expect(bfsSolution!.length).toBe(puzzle.optimalPar);

      // Simulate BFS solution step-by-step and verify solved state
      let cur = [...puzzle.initialNotches];
      let usedGatedDial = false;
      for (const mv of bfsSolution!) {
        if (puzzle.dials[mv.dial].lockGate !== null) usedGatedDial = true;
        const nxt = applyMove(puzzle.dials, cur, mv);
        expect(nxt).not.toBeNull();
        // Verify strict local reversibility
        const back = applyMove(puzzle.dials, nxt!, {
          dial: mv.dial,
          dir: (mv.dir === 1 ? -1 : 1) as 1 | -1,
        });
        expect(back).toEqual(cur);
        cur = nxt!;
      }
      expect(evaluateLockState(puzzle, cur).isSolved).toBe(true);
      expect(usedGatedDial).toBe(true);
    });
  }

  it('returns empty move array when solving an already-solved state', () => {
    const puzzle = generateDailyPuzzle('2026-12-04');
    const solved = new Array(puzzle.dialCount).fill(0);
    expect(solveLockBfs(puzzle.dials, solved)).toEqual([]);
    expect(getOptimalHint(puzzle, solved)).toBeNull();
  });

  it('guides a complete automated playthrough via getOptimalHint on Standard, Precision, and Master tiers', () => {
    const tiers = [
      generatePracticePuzzle('UNIT-4D', 'Standard'),
      generatePracticePuzzle('UNIT-5P', 'Precision'),
      generatePracticePuzzle('UNIT-5M', 'Master'),
    ];

    for (const puzzle of tiers) {
      let cur = [...puzzle.initialNotches];
      let expectedRem = puzzle.optimalPar;
      while (expectedRem > 0) {
        const hint = getOptimalHint(puzzle, cur);
        expect(hint).not.toBeNull();
        expect(hint!.remainingMoves).toBe(expectedRem);
        const nxt = applyMove(puzzle.dials, cur, hint!.move);
        expect(nxt).not.toBeNull();
        cur = nxt!;
        expectedRem -= 1;
      }
      expect(evaluateLockState(puzzle, cur).isSolved).toBe(true);
      expect(getOptimalHint(puzzle, cur)).toBeNull();
    }
  });

  it('recovers without deadlocks after 12 arbitrary off-path player moves', () => {
    const puzzle = generateDailyPuzzle('2026-12-06'); // 5-dial Master with 2 gates
    const rng = mulberry32(998877);
    let cur = [...puzzle.initialNotches];
    for (let step = 0; step < 12; step++) {
      const unlockedDials = puzzle.dials
        .map((d) => d.id)
        .filter((id) => isDialUnlocked(puzzle.dials, cur, id));
      expect(unlockedDials.length).toBeGreaterThan(0);
      const chosen = unlockedDials[Math.floor(rng() * unlockedDials.length)];
      const dir = rng() < 0.5 ? 1 : -1;
      const nxt = applyMove(puzzle.dials, cur, { dial: chosen, dir });
      expect(nxt).not.toBeNull();
      cur = nxt!;
    }
    const recovery = solveLockBfs(puzzle.dials, cur);
    expect(recovery).not.toBeNull();
    let check = [...cur];
    for (const mv of recovery!) {
      check = applyMove(puzzle.dials, check, mv)!;
    }
    expect(evaluateLockState(puzzle, check).isSolved).toBe(true);
  });

  it('normalizes practice seeds and falls back safely on blank seed input', () => {
    const p = generatePracticePuzzle('  vl-9x!@# ', 'Standard');
    expect(p.mode).toBe('practice');
    expect(p.dialCount).toBe(4);
    expect(p.seedLabel).toBe('VL-9X');

    const fallback = generatePracticePuzzle('   ', 'Master');
    expect(fallback.seedLabel).toBe('VL-1042');
    expect(fallback.dialCount).toBe(5);
  });

  it('produces deterministic practice puzzles per seed and distinct vaults per tier', () => {
    const a1 = generatePracticePuzzle('VL-7721', 'Standard');
    const a2 = generatePracticePuzzle('VL-7721', 'Standard');
    const b1 = generatePracticePuzzle('VL-7721', 'Master');
    expect(a1).toEqual(a2);
    expect(a1.dialCount).toBe(4);
    expect(b1.dialCount).toBe(5);
    expect(b1.dials.filter((d) => d.lockGate !== null).length).toBe(2);
  });

  it('enforces two-stage cascaded interlock gates properly (D1 unlocks D4, D4 unlocks D5)', () => {
    const cascadeDials: DialSpec[] = [
      { id: 0, code: 'D1', label: 'A', couplings: [{ target: 1, ratio: 1 }], lockGate: null },
      { id: 1, code: 'D2', label: 'B', couplings: [{ target: 2, ratio: -1 }], lockGate: null },
      { id: 2, code: 'D3', label: 'C', couplings: [{ target: 3, ratio: 1 }], lockGate: null },
      { id: 3, code: 'D4', label: 'D', couplings: [{ target: 1, ratio: -1 }], lockGate: 0 },
      { id: 4, code: 'D5', label: 'E', couplings: [{ target: 0, ratio: 1 }], lockGate: 3 },
    ];
    // D1=1, D4=2 -> both D4 and D5 locked
    expect(isDialUnlocked(cascadeDials, [1, 0, 0, 2, 1], 3)).toBe(false);
    expect(isDialUnlocked(cascadeDials, [1, 0, 0, 2, 1], 4)).toBe(false);
    // D1=0, D4=2 -> D4 unlocked, D5 still locked
    expect(isDialUnlocked(cascadeDials, [0, 0, 0, 2, 1], 3)).toBe(true);
    expect(isDialUnlocked(cascadeDials, [0, 0, 0, 2, 1], 4)).toBe(false);
    // D1=0, D4=0 -> both D4 and D5 unlocked
    expect(isDialUnlocked(cascadeDials, [0, 0, 0, 0, 1], 3)).toBe(true);
    expect(isDialUnlocked(cascadeDials, [0, 0, 0, 0, 1], 4)).toBe(true);
  });

  it('returns null from solveLockBfs when notch array length mismatches dial count', () => {
    const puzzle = generateDailyPuzzle('2026-12-04');
    expect(solveLockBfs(puzzle.dials, [0, 0, 0])).toBeNull();
  });
});

describe('lockEngine — ratings, formatting, and spoiler-free share cards', () => {
  it('computes Gold, Silver, and Bronze ratings accurately', () => {
    expect(computeRatingTier(6, 6, 0)).toBe('Gold');
    expect(computeRatingTier(5, 6, 0)).toBe('Gold');
    expect(computeRatingTier(6, 6, 1)).toBe('Silver');
    expect(computeRatingTier(7, 6, 0)).toBe('Silver');
    expect(computeRatingTier(8, 6, 0)).toBe('Silver');
    expect(computeRatingTier(9, 6, 0)).toBe('Bronze');
  });

  it('formats durations cleanly with zero-padded seconds', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(9)).toBe('0:09');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(-10)).toBe('0:00');
  });

  it('builds spoiler-free daily share card without leaking dial moves or directions', () => {
    const puzzle = generateDailyPuzzle('2026-12-04');
    const card = buildSpoilerFreeShareCard({
      puzzle,
      alignedHistory: [1, 2, 2, 3, 4, 5],
      movesUsed: puzzle.optimalPar,
      elapsedSec: 42,
      hintsUsed: 0,
      streak: 4,
    });
    expect(card).toContain(`VectorLock Daily #${puzzle.puzzleNumber} (2026-12-04) — Gold`);
    expect(card).toContain(`${puzzle.optimalPar}/${puzzle.optimalPar} moves`);
    expect(card).toContain('0:42');
    expect(card).toContain('4d streak');
    expect(card).toContain('■□□□□ -> ■■□□□ -> ■■□□□ -> ■■■□□ -> ■■■■□ -> ■■■■■');
    expect(card).not.toMatch(/\bD[1-5]\b/);
    expect(card).not.toContain('CW');
    expect(card).not.toContain('CCW');
  });

  it('truncates long alignment traces cleanly in share cards', () => {
    const puzzle = generatePracticePuzzle('VL-LONG', 'Standard');
    const card = buildSpoilerFreeShareCard({
      puzzle,
      alignedHistory: [0, 1, 1, 2, 1, 2, 2, 3, 2, 3, 3, 4],
      movesUsed: 11,
      elapsedSec: 125,
      hintsUsed: 2,
      streak: 0,
    });
    expect(card).toContain('VectorLock Practice VL-LONG — Bronze');
    expect(card).toContain('...');
    expect(card).toContain('■■■■');
    expect(card).not.toContain('streak');
  });
});
