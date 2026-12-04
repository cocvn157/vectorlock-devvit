export const SECTORS = 6;
export const EPOCH_UTC = '2026-01-01';

export type DialDirection = 1 | -1;
export type CouplingRatio = 1 | -1;
export type VaultTier = 'Standard' | 'Precision' | 'Master';
export type RatingTier = 'Gold' | 'Silver' | 'Bronze';

export interface CouplingLink {
  target: number;
  ratio: CouplingRatio;
}

export interface DialSpec {
  id: number;
  code: string;
  label: string;
  couplings: CouplingLink[];
  lockGate: number | null;
}

export interface LockMove {
  dial: number;
  dir: DialDirection;
}

export interface LockPuzzle {
  id: string;
  mode: 'daily' | 'practice';
  dateKey: string;
  puzzleNumber: number;
  seedLabel: string;
  title: string;
  tier: VaultTier;
  dialCount: 4 | 5;
  dials: DialSpec[];
  initialNotches: number[];
  optimalPar: number;
  optimalSampleMoves: LockMove[];
}

export interface LockEvaluation {
  isSolved: boolean;
  alignedCount: number;
  totalDials: number;
  unlockedFlags: boolean[];
  lockedDialIndices: number[];
  notchDistanceSum: number;
}

export interface OptimalHintResult {
  move: LockMove;
  remainingMoves: number;
}

export interface ShareCardParams {
  puzzle: LockPuzzle;
  alignedHistory: number[];
  movesUsed: number;
  elapsedSec: number;
  hintsUsed: number;
  streak: number;
}

const DIAL_LABELS_4 = ['Input Ring', 'Transfer Spur', 'Phase Idler', 'Vault Core'] as const;
const DIAL_LABELS_5 = [
  'Input Ring',
  'Transfer Spur',
  'Phase Idler',
  'Detent Collar',
  'Master Bolt',
] as const;

export function mod6(n: number): number {
  return ((n % SECTORS) + SECTORS) % SECTORS;
}

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getUtcDateKey(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getPrevUtcDateKey(dateKey: string, daysBack: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - daysBack));
  return getUtcDateKey(dt);
}

export function getArchiveDateKeys(todayKey: string, count = 7): string[] {
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    keys.push(getPrevUtcDateKey(todayKey, i));
  }
  return keys;
}

export function getPuzzleNumber(dateKey: string): number {
  const [ey, em, ed] = EPOCH_UTC.split('-').map(Number);
  const [y, m, d] = dateKey.split('-').map(Number);
  const epochMs = Date.UTC(ey, em - 1, ed);
  const targetMs = Date.UTC(y, m - 1, d);
  const diffDays = Math.floor((targetMs - epochMs) / 86400000);
  return Math.max(1, diffDays + 1);
}

export function getTierForDate(dateKey: string): VaultTier {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow === 0) return 'Master';
  if (dow >= 1 && dow <= 3) return 'Standard';
  return 'Precision';
}

export function encodeNotches(notches: readonly number[]): number {
  let code = 0;
  for (let i = 0; i < notches.length; i++) {
    code = code * SECTORS + mod6(notches[i]);
  }
  return code;
}

export function decodeNotches(code: number, dialCount: number): number[] {
  const out = new Array<number>(dialCount);
  let rem = code;
  for (let i = dialCount - 1; i >= 0; i--) {
    out[i] = rem % SECTORS;
    rem = Math.floor(rem / SECTORS);
  }
  return out;
}

export function isDialUnlocked(
  dials: readonly DialSpec[],
  notches: readonly number[],
  dialIndex: number
): boolean {
  const spec = dials[dialIndex];
  if (!spec) return false;
  if (spec.lockGate === null) return true;
  return mod6(notches[spec.lockGate]) === 0;
}

export function previewMoveDeltas(
  dials: readonly DialSpec[],
  notches: readonly number[],
  move: LockMove
): number[] | null {
  if (move.dial < 0 || move.dial >= dials.length) return null;
  if (move.dir !== 1 && move.dir !== -1) return null;
  if (!isDialUnlocked(dials, notches, move.dial)) return null;

  const deltas = new Array<number>(dials.length).fill(0);
  deltas[move.dial] = move.dir;
  const spec = dials[move.dial];
  for (let i = 0; i < spec.couplings.length; i++) {
    const link = spec.couplings[i];
    deltas[link.target] += move.dir * link.ratio;
  }
  return deltas;
}

export function applyMove(
  dials: readonly DialSpec[],
  notches: readonly number[],
  move: LockMove
): number[] | null {
  const deltas = previewMoveDeltas(dials, notches, move);
  if (!deltas) return null;
  const next = new Array<number>(notches.length);
  for (let i = 0; i < notches.length; i++) {
    next[i] = mod6(notches[i] + deltas[i]);
  }
  return next;
}

export function evaluateLockState(
  puzzle: Pick<LockPuzzle, 'dials' | 'dialCount'>,
  notches: readonly number[]
): LockEvaluation {
  const totalDials = puzzle.dialCount;
  let alignedCount = 0;
  let notchDistanceSum = 0;
  const unlockedFlags: boolean[] = [];
  const lockedDialIndices: number[] = [];

  for (let i = 0; i < totalDials; i++) {
    const v = mod6(notches[i] ?? 0);
    if (v === 0) alignedCount += 1;
    notchDistanceSum += Math.min(v, SECTORS - v);
    const unlocked = isDialUnlocked(puzzle.dials, notches, i);
    unlockedFlags.push(unlocked);
    if (!unlocked) lockedDialIndices.push(i);
  }

  return {
    isSolved: alignedCount === totalDials,
    alignedCount,
    totalDials,
    unlockedFlags,
    lockedDialIndices,
    notchDistanceSum,
  };
}

interface DistanceTable {
  dist: Int16Array;
  nextDial: Int8Array;
  nextDir: Int8Array;
  nextState: Int32Array;
}

/**
 * Exact BFS from solved state (code = 0).
 * Invariant guaranteed by generator: for every dial k, lockGate(k) is never in {k} U couplings(k).
 * Therefore every move (k, dir) is strictly reversible: S --(k, dir)--> S' iff S' --(k, -dir)--> S.
 * Thus BFS backward from 0 computes exact shortest forward distances and next optimal moves from every state.
 */
function computeDistanceTable(dials: readonly DialSpec[], allowGated: boolean): DistanceTable {
  const n = dials.length;
  const totalStates = Math.pow(SECTORS, n);
  const dist = new Int16Array(totalStates);
  dist.fill(-1);
  const nextDial = new Int8Array(totalStates);
  nextDial.fill(-1);
  const nextDir = new Int8Array(totalStates);
  const nextState = new Int32Array(totalStates);
  nextState.fill(-1);

  // Precompute per-dial delta tables for zero-allocation inner loop
  const moveMasks: Array<{
    dial: number;
    lockGate: number;
    deltasPos: number[];
    deltasNeg: number[];
  }> = [];

  for (let k = 0; k < n; k++) {
    const spec = dials[k];
    if (!allowGated && spec.lockGate !== null) continue;
    const dPos = new Array<number>(n).fill(0);
    const dNeg = new Array<number>(n).fill(0);
    dPos[k] = 1;
    dNeg[k] = 5; // -1 mod 6
    for (const c of spec.couplings) {
      dPos[c.target] = c.ratio === 1 ? 1 : 5;
      dNeg[c.target] = c.ratio === 1 ? 5 : 1;
    }
    moveMasks.push({
      dial: k,
      lockGate: spec.lockGate === null ? -1 : spec.lockGate,
      deltasPos: dPos,
      deltasNeg: dNeg,
    });
  }

  const queue = new Int32Array(totalStates);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;

  const digits = new Array<number>(n);

  while (head < tail) {
    const cur = queue[head++];
    const curDist = dist[cur];

    // Decode digits in-place
    let rem = cur;
    for (let i = n - 1; i >= 0; i--) {
      digits[i] = rem % SECTORS;
      rem = (rem - digits[i]) / SECTORS;
    }

    for (let m = 0; m < moveMasks.length; m++) {
      const mask = moveMasks[m];
      if (mask.lockGate !== -1 && digits[mask.lockGate] !== 0) {
        continue;
      }

      // Transition with +1 backward (so forward move from neighbor to cur is -1)
      let codePos = 0;
      for (let i = 0; i < n; i++) {
        const v = digits[i] + mask.deltasPos[i];
        codePos = codePos * SECTORS + (v >= SECTORS ? v - SECTORS : v);
      }
      if (dist[codePos] === -1) {
        dist[codePos] = curDist + 1;
        nextDial[codePos] = mask.dial;
        nextDir[codePos] = -1;
        nextState[codePos] = cur;
        queue[tail++] = codePos;
      }

      // Transition with -1 backward (so forward move from neighbor to cur is +1)
      let codeNeg = 0;
      for (let i = 0; i < n; i++) {
        const v = digits[i] + mask.deltasNeg[i];
        codeNeg = codeNeg * SECTORS + (v >= SECTORS ? v - SECTORS : v);
      }
      if (dist[codeNeg] === -1) {
        dist[codeNeg] = curDist + 1;
        nextDial[codeNeg] = mask.dial;
        nextDir[codeNeg] = 1;
        nextState[codeNeg] = cur;
        queue[tail++] = codeNeg;
      }
    }
  }

  return { dist, nextDial, nextDir, nextState };
}

function extractPathFromTable(table: DistanceTable, startCode: number): LockMove[] | null {
  if (startCode < 0 || startCode >= table.dist.length) return null;
  const d = table.dist[startCode];
  if (d === -1) return null;
  const path: LockMove[] = [];
  let cur = startCode;
  while (cur !== 0) {
    const dial = table.nextDial[cur];
    const dir = table.nextDir[cur] as DialDirection;
    path.push({ dial, dir });
    cur = table.nextState[cur];
    if (path.length > d + 2) return null;
  }
  return path;
}

export function solveLockBfs(
  dials: readonly DialSpec[],
  startNotches: readonly number[]
): LockMove[] | null {
  if (dials.length !== startNotches.length) return null;
  const startCode = encodeNotches(startNotches);
  if (startCode === 0) return [];
  const table = computeDistanceTable(dials, true);
  return extractPathFromTable(table, startCode);
}

export function getOptimalHint(
  puzzle: Pick<LockPuzzle, 'dials' | 'dialCount'>,
  currentNotches: readonly number[]
): OptimalHintResult | null {
  const path = solveLockBfs(puzzle.dials, currentNotches);
  if (!path || path.length === 0) return null;
  return {
    move: path[0],
    remainingMoves: path.length,
  };
}

function isGraphWeaklyConnected(dials: readonly DialSpec[]): boolean {
  const n = dials.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (const c of dials[i].couplings) {
      adj[i].push(c.target);
      adj[c.target].push(i);
    }
  }
  const visited = new Array<boolean>(n).fill(false);
  const stack = [0];
  visited[0] = true;
  let seen = 1;
  while (stack.length > 0) {
    const u = stack.pop()!;
    for (const v of adj[u]) {
      if (!visited[v]) {
        visited[v] = true;
        seen += 1;
        stack.push(v);
      }
    }
  }
  return seen === n;
}

function buildCandidateTopology(
  dialCount: 4 | 5,
  gateCount: 1 | 2,
  rng: () => number
): DialSpec[] | null {
  const labels = dialCount === 4 ? DIAL_LABELS_4 : DIAL_LABELS_5;
  const lockGates: Array<number | null> = new Array<number | null>(dialCount).fill(null);

  if (gateCount === 1) {
    // Final vault core dial is gated by one of the earlier dials
    lockGates[dialCount - 1] = Math.floor(rng() * (dialCount - 1));
  } else {
    // 5-dial Master Vault: 2 gates (either 2-stage cascade or dual independent)
    const g1 = Math.floor(rng() * 3); // 0, 1, or 2
    lockGates[3] = g1;
    if (rng() < 0.65) {
      // 2-stage cascade: g1 unlocks D4, D4 unlocks D5
      lockGates[4] = 3;
    } else {
      const others = [0, 1, 2].filter((x) => x !== g1);
      lockGates[4] = others[Math.floor(rng() * others.length)];
    }
  }

  const dials: DialSpec[] = [];
  let posCount = 0;
  let negCount = 0;

  for (let i = 0; i < dialCount; i++) {
    const forbidden = new Set<number>([i]);
    if (lockGates[i] !== null) {
      // Strictly enforce reversibility invariant: dial never drives its own lockGate
      forbidden.add(lockGates[i]!);
    }
    const candidates: number[] = [];
    for (let j = 0; j < dialCount; j++) {
      if (!forbidden.has(j)) candidates.push(j);
    }

    // Shuffle candidates
    for (let k = candidates.length - 1; k > 0; k--) {
      const r = Math.floor(rng() * (k + 1));
      const tmp = candidates[k];
      candidates[k] = candidates[r];
      candidates[r] = tmp;
    }

    // 1 or 2 couplings per dial (balanced mix for readable blueprint & rich coupling)
    const desiredLinks = i === dialCount - 1 ? 2 : rng() < 0.55 ? 2 : 1;
    const linkCount = Math.min(desiredLinks, candidates.length);
    const couplings: CouplingLink[] = [];

    for (let c = 0; c < linkCount; c++) {
      const ratio: CouplingRatio = rng() < 0.5 ? 1 : -1;
      if (ratio === 1) posCount += 1;
      else negCount += 1;
      couplings.push({ target: candidates[c], ratio });
    }
    couplings.sort((a, b) => a.target - b.target);

    dials.push({
      id: i,
      code: `D${i + 1}`,
      label: labels[i],
      couplings,
      lockGate: lockGates[i],
    });
  }

  // Ensure both co-rotating (+1) and counter-rotating (-1) gears are well represented
  if (posCount < 2 || negCount < 2) return null;
  if (!isGraphWeaklyConnected(dials)) return null;

  return dials;
}

function buildFallbackTopology(dialCount: 4 | 5, gateCount: 1 | 2): DialSpec[] {
  if (dialCount === 4) {
    return [
      { id: 0, code: 'D1', label: DIAL_LABELS_4[0], couplings: [{ target: 1, ratio: 1 }], lockGate: null },
      { id: 1, code: 'D2', label: DIAL_LABELS_4[1], couplings: [{ target: 2, ratio: -1 }, { target: 3, ratio: 1 }], lockGate: null },
      { id: 2, code: 'D3', label: DIAL_LABELS_4[2], couplings: [{ target: 0, ratio: -1 }], lockGate: null },
      { id: 3, code: 'D4', label: DIAL_LABELS_4[3], couplings: [{ target: 1, ratio: -1 }, { target: 2, ratio: 1 }], lockGate: 0 },
    ];
  }
  return [
    { id: 0, code: 'D1', label: DIAL_LABELS_5[0], couplings: [{ target: 1, ratio: 1 }, { target: 2, ratio: -1 }], lockGate: null },
    { id: 1, code: 'D2', label: DIAL_LABELS_5[1], couplings: [{ target: 3, ratio: 1 }], lockGate: null },
    { id: 2, code: 'D3', label: DIAL_LABELS_5[2], couplings: [{ target: 0, ratio: -1 }, { target: 4, ratio: 1 }], lockGate: null },
    { id: 3, code: 'D4', label: DIAL_LABELS_5[3], couplings: [{ target: 1, ratio: -1 }, { target: 2, ratio: 1 }], lockGate: gateCount === 2 ? 0 : null },
    { id: 4, code: 'D5', label: DIAL_LABELS_5[4], couplings: [{ target: 0, ratio: 1 }, { target: 2, ratio: -1 }], lockGate: gateCount === 2 ? 3 : 1 },
  ];
}

export interface GeneratePuzzleOptions {
  seedKey: string;
  mode: 'daily' | 'practice';
  dateKey: string;
  puzzleNumber: number;
  seedLabel: string;
  title: string;
  tier: VaultTier;
}

export function generateLockPuzzle(opts: GeneratePuzzleOptions): LockPuzzle {
  const dialCount: 4 | 5 = opts.tier === 'Standard' ? 4 : 5;
  const gateCount: 1 | 2 = opts.tier === 'Master' ? 2 : 1;
  const [minPar, maxPar] =
    opts.tier === 'Standard' ? [4, 7] : opts.tier === 'Precision' ? [5, 8] : [6, 9];

  const baseSeed = fnv1a32(`vectorlock-v1:${opts.seedKey}:${opts.tier}`);
  const rng = mulberry32(baseSeed);

  // Pick a preferred par within [minPar, maxPar] for rich day-to-day variety
  const preferredPar = minPar + Math.floor(rng() * (maxPar - minPar + 1));

  for (let attempt = 0; attempt < 64; attempt++) {
    const dials =
      attempt < 60
        ? buildCandidateTopology(dialCount, gateCount, rng)
        : buildFallbackTopology(dialCount, gateCount);
    if (!dials) continue;

    const fullTable = computeDistanceTable(dials, true);
    const noGateTable = computeDistanceTable(dials, false);
    const totalStates = fullTable.dist.length;

    const preferredCandidates: number[] = [];
    const rangeCandidates: number[] = [];

    for (let code = 1; code < totalStates; code++) {
      const d = fullTable.dist[code];
      if (d < minPar || d > maxPar) continue;

      // Require that optimal par strictly uses at least one interlock-gated dial
      const noGateD = noGateTable.dist[code];
      if (noGateD !== -1 && noGateD <= d) continue;

      const notches = decodeNotches(code, dialCount);

      // Every gated dial must start visibly locked (its gate dial != 0)
      let allGatesInitiallyLocked = true;
      for (let i = 0; i < dialCount; i++) {
        const g = dials[i].lockGate;
        if (g !== null && notches[g] === 0) {
          allGatesInitiallyLocked = false;
          break;
        }
      }
      if (!allGatesInitiallyLocked) continue;

      // Require at least N - 1 dials to start off the 12 o'clock keyway
      let nonZero = 0;
      for (let i = 0; i < dialCount; i++) {
        if (notches[i] !== 0) nonZero += 1;
      }
      if (nonZero < dialCount - 1) continue;

      if (d === preferredPar) {
        preferredCandidates.push(code);
      } else {
        rangeCandidates.push(code);
      }
    }

    const pool = preferredCandidates.length > 0 ? preferredCandidates : rangeCandidates;
    if (pool.length === 0) continue;

    const chosenCode = pool[Math.floor(rng() * pool.length)];
    const initialNotches = decodeNotches(chosenCode, dialCount);
    const optimalSampleMoves = extractPathFromTable(fullTable, chosenCode) || [];
    const optimalPar = fullTable.dist[chosenCode];

    // Sanity check forward simulation matches exact optimalPar
    let sim = [...initialNotches];
    let valid = optimalSampleMoves.length === optimalPar;
    for (const mv of optimalSampleMoves) {
      const nxt = applyMove(dials, sim, mv);
      if (!nxt) {
        valid = false;
        break;
      }
      sim = nxt;
    }
    if (!valid || encodeNotches(sim) !== 0) continue;

    return {
      id: opts.mode === 'daily' ? `daily-${opts.dateKey}` : `practice-${opts.seedLabel}`,
      mode: opts.mode,
      dateKey: opts.dateKey,
      puzzleNumber: opts.puzzleNumber,
      seedLabel: opts.seedLabel,
      title: opts.title,
      tier: opts.tier,
      dialCount,
      dials,
      initialNotches,
      optimalPar,
      optimalSampleMoves,
    };
  }

  // Deterministic guaranteed fallback
  const fallbackDials = buildFallbackTopology(dialCount, gateCount);
  const fullTable = computeDistanceTable(fallbackDials, true);
  let chosenCode = 1;
  for (let code = 1; code < fullTable.dist.length; code++) {
    if (fullTable.dist[code] >= minPar && fullTable.dist[code] <= maxPar) {
      chosenCode = code;
      break;
    }
  }
  const initialNotches = decodeNotches(chosenCode, dialCount);
  const optimalSampleMoves = extractPathFromTable(fullTable, chosenCode) || [];
  return {
    id: opts.mode === 'daily' ? `daily-${opts.dateKey}` : `practice-${opts.seedLabel}`,
    mode: opts.mode,
    dateKey: opts.dateKey,
    puzzleNumber: opts.puzzleNumber,
    seedLabel: opts.seedLabel,
    title: opts.title,
    tier: opts.tier,
    dialCount,
    dials: fallbackDials,
    initialNotches,
    optimalPar: fullTable.dist[chosenCode],
    optimalSampleMoves,
  };
}

export function generateDailyPuzzle(dateKey: string = getUtcDateKey()): LockPuzzle {
  const puzzleNumber = getPuzzleNumber(dateKey);
  const tier = getTierForDate(dateKey);
  return generateLockPuzzle({
    seedKey: `utc:${dateKey}`,
    mode: 'daily',
    dateKey,
    puzzleNumber,
    seedLabel: dateKey,
    title: `Vault #${puzzleNumber}`,
    tier,
  });
}

export function generatePracticePuzzle(
  seedCode: string,
  tier: VaultTier = 'Precision'
): LockPuzzle {
  const cleanSeed = seedCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'VL-1042';
  return generateLockPuzzle({
    seedKey: `practice:${cleanSeed}`,
    mode: 'practice',
    dateKey: getUtcDateKey(),
    puzzleNumber: 0,
    seedLabel: cleanSeed,
    title: `Practice ${cleanSeed}`,
    tier,
  });
}

export function computeRatingTier(
  movesUsed: number,
  optimalPar: number,
  hintsUsed: number
): RatingTier {
  if (movesUsed <= optimalPar && hintsUsed === 0) return 'Gold';
  if (movesUsed <= optimalPar + 2) return 'Silver';
  return 'Bronze';
}

export function formatDuration(elapsedSec: number): string {
  const safe = Math.max(0, Math.floor(elapsedSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function buildSpoilerFreeShareCard(params: ShareCardParams): string {
  const { puzzle, alignedHistory, movesUsed, elapsedSec, hintsUsed, streak } = params;
  const tier = computeRatingTier(movesUsed, puzzle.optimalPar, hintsUsed);
  const header =
    puzzle.mode === 'daily'
      ? `VectorLock Daily #${puzzle.puzzleNumber} (${puzzle.dateKey}) — ${tier}`
      : `VectorLock Practice ${puzzle.seedLabel} — ${tier}`;

  const summary = `${puzzle.dialCount}-Dial ${puzzle.tier} Vault | ${movesUsed}/${puzzle.optimalPar} moves | ${hintsUsed} hints | ${formatDuration(elapsedSec)}${
    puzzle.mode === 'daily' ? ` | ${streak}d streak` : ''
  }`;

  // Spoiler-free alignment trace: only shows how many dials hit 12:00 after each turn
  const safeHistory =
    alignedHistory.length > 0 ? alignedHistory : [0, puzzle.dialCount];
  const displaySteps =
    safeHistory.length <= 10
      ? safeHistory
      : [...safeHistory.slice(0, 4), -1, ...safeHistory.slice(-5)];

  const traceRows = displaySteps.map((count) => {
    if (count === -1) return '...';
    const clamped = Math.max(0, Math.min(puzzle.dialCount, count));
    return `${'■'.repeat(clamped)}${'□'.repeat(puzzle.dialCount - clamped)}`;
  });

  return [
    header,
    summary,
    `Alignment trace: ${traceRows.join(' -> ')}`,
    'Play VectorLock Daily on Reddit',
  ].join('\n');
}
