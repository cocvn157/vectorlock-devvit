import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  HelpCircle,
  Lightbulb,
  Lock,
  RotateCcw,
  RotateCw,
  Send,
  Shuffle,
  Sliders,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  applyMove,
  buildSpoilerFreeShareCard,
  computeRatingTier,
  evaluateLockState,
  formatDuration,
  generateDailyPuzzle,
  generatePracticePuzzle,
  getArchiveDateKeys,
  getOptimalHint,
  getTierForDate,
  getUtcDateKey,
  isDialUnlocked,
  previewMoveDeltas,
  type DialDirection,
  type LockMove,
  type LockPuzzle,
  type VaultTier,
} from '../shared/lockEngine.js';
import {
  fetchDailySession,
  getLocalArchiveClears,
  postShareComment,
  submitDailyClear,
  type ClearRecord,
  type DailyStatsSummary,
  type LeaderboardEntry,
} from './api.js';
import { VaultSchematic } from './components/VaultSchematic.js';
import { playBlockedPin, playGateRelease, playTumblerClick, playVaultOpen } from './sound.js';

type ActiveMode = 'daily' | 'archive' | 'practice';

interface HistorySnapshot {
  notches: number[];
  visualAngles: number[];
  alignedCount: number;
  move: LockMove;
}

function randomPracticeSeed(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'VL-';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export const App: React.FC = () => {
  const todayKey = useMemo(() => getUtcDateKey(), []);
  const archiveDates = useMemo(() => getArchiveDateKeys(todayKey, 7), [todayKey]);

  const [activeMode, setActiveMode] = useState<ActiveMode>('daily');
  const [serverMode, setServerMode] = useState<'devvit' | 'standalone'>('standalone');
  const [username, setUsername] = useState<string>('local_player');
  const [activeDateKey, setActiveDateKey] = useState<string>(todayKey);

  // Practice mode state
  const [practiceTier, setPracticeTier] = useState<VaultTier>('Precision');
  const [practiceSeedInput, setPracticeSeedInput] = useState<string>('VL-4096');

  // Core puzzle state
  const [puzzle, setPuzzle] = useState<LockPuzzle>(() => generateDailyPuzzle(todayKey));
  const [notches, setNotches] = useState<number[]>(() => [...puzzle.initialNotches]);
  const [visualAngles, setVisualAngles] = useState<number[]>(() =>
    puzzle.initialNotches.map((n) => n * 60)
  );
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [selectedDial, setSelectedDial] = useState<number>(0);
  const [hoveredDial, setHoveredDial] = useState<number | null>(null);
  const [hoveredDir, setHoveredDir] = useState<DialDirection | null>(null);

  const [hintsUsed, setHintsUsed] = useState<number>(0);
  const [hintMove, setHintMove] = useState<LockMove | null>(null);
  const [hintStateStamp, setHintStateStamp] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [statusNotice, setStatusNotice] = useState<{
    text: string;
    tone: 'neutral' | 'warn' | 'good';
  }>({
    text: 'Select a dial and align all notches to 12:00',
    tone: 'neutral',
  });

  // Session, stats, share & UI chrome
  const [streak, setStreak] = useState<number>(0);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [stats, setStats] = useState<DailyStatsSummary>(() => ({
    dateKey: todayKey,
    optimalPar: puzzle.optimalPar,
    totalClears: 0,
    goldClears: 0,
    silverClears: 0,
    bronzeClears: 0,
    totalMovesSum: 0,
    avgMoves: 0,
  }));
  const [archiveClears, setArchiveClears] = useState<Record<string, ClearRecord>>(() =>
    getLocalArchiveClears()
  );

  const [solvedShareCard, setSolvedShareCard] = useState<string>('');
  const [copiedCard, setCopiedCard] = useState<boolean>(false);
  const [redditPostState, setRedditPostState] = useState<'idle' | 'posting' | 'posted' | 'error'>(
    'idle'
  );
  const [redditPostMsg, setRedditPostMsg] = useState<string>('');
  const [muted, setMuted] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(false);

  const submittedPuzzleRef = useRef<string>('');

  const evaluation = useMemo(() => evaluateLockState(puzzle, notches), [puzzle, notches]);
  const isSolved = evaluation.isSolved;
  const movesUsed = history.length;

  const resetBoardForPuzzle = useCallback((nextPuzzle: LockPuzzle) => {
    setPuzzle(nextPuzzle);
    setNotches([...nextPuzzle.initialNotches]);
    setVisualAngles(nextPuzzle.initialNotches.map((n) => n * 60));
    setHistory([]);
    setSelectedDial(0);
    setHoveredDial(null);
    setHoveredDir(null);
    setHintsUsed(0);
    setHintMove(null);
    setHintStateStamp('');
    setElapsedSec(0);
    setSolvedShareCard('');
    setCopiedCard(false);
    setRedditPostState('idle');
    setRedditPostMsg('');
    submittedPuzzleRef.current = '';
    setStatusNotice({
      text: `Loaded ${nextPuzzle.title} — par ${nextPuzzle.optimalPar} moves`,
      tone: 'neutral',
    });
  }, []);

  const loadDailyDate = useCallback(
    async (dateKey: string) => {
      setActiveDateKey(dateKey);
      const session = await fetchDailySession(dateKey);
      setServerMode(session.mode);
      setUsername(session.username);
      setStreak(session.streak);
      setLeaderboard(session.leaderboard);
      setStats(session.stats);
      setArchiveClears(getLocalArchiveClears());
      resetBoardForPuzzle(session.puzzle);
    },
    [resetBoardForPuzzle]
  );

  // Initial load
  useEffect(() => {
    loadDailyDate(todayKey);
  }, [loadDailyDate, todayKey]);

  // 1-second clock while unsolved
  useEffect(() => {
    if (isSolved) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isSolved, puzzle.id]);

  // Trigger clear submission when vault transitions to solved
  useEffect(() => {
    if (!isSolved) return;
    const stamp = `${puzzle.id}:${movesUsed}:${hintsUsed}`;
    if (submittedPuzzleRef.current === stamp) return;
    submittedPuzzleRef.current = stamp;

    playVaultOpen(muted);

    const initialAligned = evaluateLockState(puzzle, puzzle.initialNotches).alignedCount;
    const alignedHistory = [initialAligned, ...history.map((h) => h.alignedCount)];

    submitDailyClear({
      mode: serverMode,
      puzzle,
      finalNotches: notches,
      alignedHistory,
      movesUsed: Math.max(1, movesUsed),
      elapsedSec: Math.max(1, elapsedSec),
      hintsUsed,
    }).then((res) => {
      setStreak(res.streak);
      setLeaderboard(res.leaderboard);
      setStats(res.stats);
      setSolvedShareCard(res.shareCard);
      setArchiveClears(getLocalArchiveClears());
      setStatusNotice({
        text: `Vault unlocked in ${movesUsed} moves (${res.tier})`,
        tone: 'good',
      });
    });
  }, [
    elapsedSec,
    hintsUsed,
    history,
    isSolved,
    movesUsed,
    muted,
    notches,
    puzzle,
    serverMode,
  ]);

  const handleStepDial = useCallback(
    (dialIndex: number, dir: DialDirection) => {
      if (isSolved) return;
      const spec = puzzle.dials[dialIndex];
      if (!spec) return;

      if (!isDialUnlocked(puzzle.dials, notches, dialIndex)) {
        playBlockedPin(muted);
        const gateCode = spec.lockGate !== null ? `D${spec.lockGate + 1}` : 'gate';
        setStatusNotice({
          text: `${spec.code} is pinned until ${gateCode} reaches 0`,
          tone: 'warn',
        });
        return;
      }

      const deltas = previewMoveDeltas(puzzle.dials, notches, { dial: dialIndex, dir });
      const nextNotches = applyMove(puzzle.dials, notches, { dial: dialIndex, dir });
      if (!deltas || !nextNotches) return;

      const prevEval = evaluateLockState(puzzle, notches);
      const nextEval = evaluateLockState(puzzle, nextNotches);

      // Check if any previously locked dial just unlocked
      const newlyUnlocked = puzzle.dials.find(
        (_d, idx) => !prevEval.unlockedFlags[idx] && nextEval.unlockedFlags[idx]
      );

      const nextAngles = visualAngles.map((ang, idx) => ang + deltas[idx] * 60);

      setHistory((prev) => [
        ...prev,
        {
          notches: [...notches],
          visualAngles: [...visualAngles],
          alignedCount: nextEval.alignedCount,
          move: { dial: dialIndex, dir },
        },
      ]);
      setNotches(nextNotches);
      setVisualAngles(nextAngles);
      setSelectedDial(dialIndex);
      setHintMove(null);

      if (!nextEval.isSolved) {
        if (newlyUnlocked) {
          playGateRelease(muted);
          setStatusNotice({
            text: `Gate aligned — ${newlyUnlocked.code} unlocked`,
            tone: 'good',
          });
        } else {
          const hitZero = nextEval.alignedCount > prevEval.alignedCount;
          playTumblerClick(muted, hitZero);
          setStatusNotice({
            text: `Stepped ${spec.code} ${dir === 1 ? 'clockwise (+1)' : 'counter-clockwise (-1)'}`,
            tone: 'neutral',
          });
        }
      }
    },
    [isSolved, muted, notches, puzzle, visualAngles]
  );

  const handleUndo = useCallback(() => {
    if (history.length === 0 || isSolved) return;
    const last = history[history.length - 1];
    setNotches(last.notches);
    setVisualAngles(last.visualAngles);
    setHistory((prev) => prev.slice(0, -1));
    setHintMove(null);
    playTumblerClick(muted, false);
    setStatusNotice({
      text: `Reverted last turn on D${last.move.dial + 1}`,
      tone: 'neutral',
    });
  }, [history, isSolved, muted]);

  const handleReset = useCallback(() => {
    if (history.length === 0 && !isSolved) return;
    resetBoardForPuzzle(puzzle);
    playTumblerClick(muted, false);
  }, [history.length, isSolved, muted, puzzle, resetBoardForPuzzle]);

  const handleHint = useCallback(() => {
    if (isSolved) return;
    const hint = getOptimalHint(puzzle, notches);
    if (!hint) return;
    const stateStamp = `${puzzle.id}:${notches.join(',')}`;
    if (hintStateStamp !== stateStamp) {
      setHintsUsed((prev) => prev + 1);
      setHintStateStamp(stateStamp);
    }
    setHintMove(hint.move);
    setSelectedDial(hint.move.dial);
    playTumblerClick(muted, false);
    setStatusNotice({
      text: `Optimal step: rotate D${hint.move.dial + 1} ${hint.move.dir === 1 ? 'CW' : 'CCW'} (${hint.remainingMoves} moves remaining)`,
      tone: 'neutral',
    });
  }, [hintStateStamp, isSolved, muted, notches, puzzle]);

  // Keyboard controls: 1-5 select dial, Q/Left CCW, E/Right CW, Z undo, R reset, H hint
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key >= '1' && e.key <= '5') {
        const idx = Number(e.key) - 1;
        if (idx < puzzle.dialCount) {
          e.preventDefault();
          setSelectedDial(idx);
        }
        return;
      }
      if (e.key === 'q' || e.key === 'Q' || e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepDial(selectedDial, -1);
      } else if (e.key === 'e' || e.key === 'E' || e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepDial(selectedDial, 1);
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        handleUndo();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleReset();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        handleHint();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHint, handleReset, handleStepDial, handleUndo, puzzle.dialCount, selectedDial]);

  const handleModeSwitch = (mode: ActiveMode) => {
    setActiveMode(mode);
    if (mode === 'daily') {
      if (puzzle.mode !== 'daily' || puzzle.dateKey !== todayKey) {
        loadDailyDate(todayKey);
      }
    } else if (mode === 'archive') {
      if (puzzle.mode !== 'daily' || puzzle.dateKey !== activeDateKey) {
        loadDailyDate(activeDateKey);
      }
    } else if (mode === 'practice') {
      if (puzzle.mode !== 'practice') {
        const next = generatePracticePuzzle(practiceSeedInput, practiceTier);
        resetBoardForPuzzle(next);
      }
    }
  };

  const handleStartPractice = (seedValue: string, tierValue: VaultTier) => {
    const next = generatePracticePuzzle(seedValue, tierValue);
    setPracticeSeedInput(next.seedLabel);
    setPracticeTier(tierValue);
    resetBoardForPuzzle(next);
  };

  const handleCopyShareCard = async () => {
    const cardText =
      solvedShareCard ||
      buildSpoilerFreeShareCard({
        puzzle,
        alignedHistory: [
          evaluateLockState(puzzle, puzzle.initialNotches).alignedCount,
          ...history.map((h) => h.alignedCount),
        ],
        movesUsed: Math.max(1, movesUsed),
        elapsedSec: Math.max(1, elapsedSec),
        hintsUsed,
        streak,
      });
    try {
      await navigator.clipboard.writeText(cardText);
      setCopiedCard(true);
      window.setTimeout(() => setCopiedCard(false), 2000);
    } catch {
      setCopiedCard(false);
    }
  };

  const handlePostReddit = async () => {
    if (!solvedShareCard) return;
    setRedditPostState('posting');
    const res = await postShareComment(solvedShareCard);
    if (res.ok) {
      setRedditPostState('posted');
      setRedditPostMsg('Posted spoiler-free card to thread');
    } else {
      setRedditPostState('error');
      setRedditPostMsg(res.error || 'Copy share card when playing outside Reddit');
    }
  };

  const selectedSpec = puzzle.dials[selectedDial] || puzzle.dials[0];
  const selectedUnlocked = isDialUnlocked(puzzle.dials, notches, selectedSpec.id);
  const previewDeltas = useMemo(() => {
    if (!hoveredDir || isSolved) return null;
    return previewMoveDeltas(puzzle.dials, notches, { dial: selectedSpec.id, dir: hoveredDir });
  }, [hoveredDir, isSolved, notches, puzzle.dials, selectedSpec.id]);

  const currentTierRating = computeRatingTier(Math.max(1, movesUsed), puzzle.optimalPar, hintsUsed);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="8.5" stroke="#18181B" strokeWidth="1.8" />
              <line
                x1="12"
                y1="4"
                x2="12"
                y2="9.5"
                stroke="#CA8A04"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <circle cx="12" cy="12" r="2.2" fill="#0369A1" />
            </svg>
          </div>
          <div className="brand-text">
            <h1 className="brand-title">VectorLock Daily</h1>
            <span className="brand-meta tabular">
              {puzzle.title} · {puzzle.dialCount}-Dial {puzzle.tier} · Par {puzzle.optimalPar}
            </span>
          </div>
        </div>

        <div className="header-controls">
          <nav className="mode-tabs" aria-label="Puzzle mode">
            <button
              type="button"
              className={`mode-tab ${activeMode === 'daily' ? 'is-active' : ''}`}
              onClick={() => handleModeSwitch('daily')}
            >
              Daily
            </button>
            <button
              type="button"
              className={`mode-tab ${activeMode === 'archive' ? 'is-active' : ''}`}
              onClick={() => handleModeSwitch('archive')}
            >
              <Calendar size={14} strokeWidth={1.6} />
              Archive
            </button>
            <button
              type="button"
              className={`mode-tab ${activeMode === 'practice' ? 'is-active' : ''}`}
              onClick={() => handleModeSwitch('practice')}
            >
              <Sliders size={14} strokeWidth={1.6} />
              Practice
            </button>
          </nav>

          <button
            type="button"
            className="icon-btn"
            aria-label="How to play"
            title="How to play"
            onClick={() => setShowHelp((prev) => !prev)}
          >
            {showHelp ? (
              <X size={16} strokeWidth={1.6} />
            ) : (
              <HelpCircle size={16} strokeWidth={1.6} />
            )}
          </button>

          <button
            type="button"
            className="icon-btn"
            aria-label={muted ? 'Unmute mechanical sound' : 'Mute mechanical sound'}
            title={muted ? 'Unmute sound' : 'Mute sound'}
            onClick={() => setMuted((prev) => !prev)}
          >
            {muted ? (
              <VolumeX size={16} strokeWidth={1.6} />
            ) : (
              <Volume2 size={16} strokeWidth={1.6} />
            )}
          </button>
        </div>
      </header>

      <main className="workbench">
        <section className="vault-panel" aria-label="Active mechanical vault">
          {showHelp && (
            <div className="help-panel" role="region" aria-label="Rules reference">
              <div className="card-header">
                <h2 className="card-title">How VectorLock works</h2>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => setShowHelp(false)}
                >
                  Close
                </button>
              </div>
              <ol className="help-list">
                <li>
                  Rotate tumbler dials clockwise (+1) or counter-clockwise (-1) across 6 sectors
                  (0–5) until every dial aligns to the 12:00 keyway (0).
                </li>
                <li>
                  Each dial drives linked neighbors: blue +1 arcs co-rotate in the same direction,
                  while copper -1 arcs reverse direction.
                </li>
                <li>
                  A dial marked Locked carries an interlock detent pin that retracts only when its
                  gate dial sits at 0. Match or beat optimal par with zero hints for Gold.
                </li>
              </ol>
            </div>
          )}

          {/* Top Telemetry Strip */}
          <div className="telemetry-strip">
            <div className="telemetry-cell">
              <span className="telemetry-label">Aligned keyways</span>
              <span
                className={`telemetry-value tabular ${isSolved ? 'is-solved' : evaluation.alignedCount > 0 ? 'is-gold' : ''}`}
              >
                {evaluation.alignedCount} / {evaluation.totalDials}
              </span>
            </div>
            <div className="telemetry-cell">
              <span className="telemetry-label">Moves</span>
              <span className="telemetry-value tabular">
                {movesUsed}
                <span className="telemetry-sub">Par {puzzle.optimalPar}</span>
              </span>
            </div>
            <div className="telemetry-cell">
              <span className="telemetry-label">Hints</span>
              <span className="telemetry-value tabular">{hintsUsed}</span>
            </div>
            <div className="telemetry-cell">
              <span className="telemetry-label">Elapsed</span>
              <span className="telemetry-value tabular">{formatDuration(elapsedSec)}</span>
            </div>
          </div>

          {/* Precision SVG Tumbler Schematic */}
          <VaultSchematic
            puzzle={puzzle}
            notches={notches}
            visualAngles={visualAngles}
            selectedDial={selectedSpec.id}
            hoveredDial={hoveredDial}
            previewDeltas={previewDeltas}
            hintMove={hintMove}
            isSolved={isSolved}
            onSelectDial={(idx) => setSelectedDial(idx)}
            onHoverDial={setHoveredDial}
            onStepDial={handleStepDial}
          />

          {/* Actuator Deck OR Solved Clear Banner */}
          {!isSolved ? (
            <div className="actuator-deck">
              <div className="dial-inspector">
                <div className="inspector-primary">
                  <span className="tabular">{selectedSpec.code}</span>
                  <span>{selectedSpec.label}</span>
                  <span className="telemetry-sub tabular">
                    Notch {notches[selectedSpec.id]} / 5
                  </span>
                </div>
                <div className="inspector-secondary">
                  {!selectedUnlocked && selectedSpec.lockGate !== null ? (
                    <span className="inspector-locked">
                      Locked by detent pin until D{selectedSpec.lockGate + 1} reaches 0
                    </span>
                  ) : (
                    <span>
                      Drives{' '}
                      {selectedSpec.couplings
                        .map((c) => `D${c.target + 1} (${c.ratio === 1 ? '+1' : '-1'})`)
                        .join(', ')}
                    </span>
                  )}
                </div>
              </div>

              <div className="action-group">
                <div className="action-primary-pair">
                  <button
                    type="button"
                    className="btn"
                    disabled={!selectedUnlocked}
                    onMouseEnter={() => setHoveredDir(-1)}
                    onMouseLeave={() => setHoveredDir(null)}
                    onClick={() => handleStepDial(selectedSpec.id, -1)}
                  >
                    <RotateCcw size={15} strokeWidth={1.6} />
                    <span>CCW</span>
                    <span className="keycap">Q</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!selectedUnlocked}
                    onMouseEnter={() => setHoveredDir(1)}
                    onMouseLeave={() => setHoveredDir(null)}
                    onClick={() => handleStepDial(selectedSpec.id, 1)}
                  >
                    <RotateCw size={15} strokeWidth={1.6} />
                    <span>CW</span>
                    <span className="keycap">E</span>
                  </button>
                </div>

                <span className="action-divider" aria-hidden="true" />

                <div className="action-utility-trio">
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={history.length === 0}
                    onClick={handleUndo}
                    title="Undo last move (Z)"
                  >
                    <Undo2 size={15} strokeWidth={1.6} />
                    <span>Undo</span>
                    <span className="keycap">Z</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={history.length === 0}
                    onClick={handleReset}
                    title="Reset vault (R)"
                  >
                    <span>Reset</span>
                    <span className="keycap">R</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={handleHint}
                    title="Optimal BFS hint (H)"
                  >
                    <Lightbulb size={15} strokeWidth={1.6} />
                    <span>Hint</span>
                    <span className="keycap">H</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="solved-card" role="status">
              <div className="solved-header">
                <div className="solved-title-row">
                  <Unlock size={18} strokeWidth={1.6} color="#15803D" />
                  <h2 className="solved-title">Vault unlocked</h2>
                  <span className={`tier-tag tier-${currentTierRating}`}>{currentTierRating}</span>
                </div>
                <span className="card-meta tabular">
                  {movesUsed} / {puzzle.optimalPar} moves · {formatDuration(elapsedSec)} ·{' '}
                  {streak}d streak
                </span>
              </div>

              <pre className="share-preview">{solvedShareCard}</pre>

              <div className="solved-actions">
                <button type="button" className="btn btn-primary" onClick={handleCopyShareCard}>
                  {copiedCard ? (
                    <Check size={15} strokeWidth={1.6} />
                  ) : (
                    <Copy size={15} strokeWidth={1.6} />
                  )}
                  <span>{copiedCard ? 'Copied card' : 'Copy share card'}</span>
                </button>

                {puzzle.mode === 'daily' && (
                  <button
                    type="button"
                    className="btn"
                    disabled={redditPostState === 'posting' || redditPostState === 'posted'}
                    onClick={handlePostReddit}
                  >
                    <Send size={15} strokeWidth={1.6} />
                    <span>
                      {redditPostState === 'posted'
                        ? 'Posted to Reddit'
                        : redditPostState === 'posting'
                          ? 'Posting'
                          : 'Post to Reddit'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    setActiveMode('practice');
                    handleStartPractice(randomPracticeSeed(), practiceTier);
                  }}
                >
                  <Shuffle size={15} strokeWidth={1.6} />
                  <span>Practice vault</span>
                </button>

                <button type="button" className="btn btn-quiet" onClick={handleReset}>
                  <span>Replay</span>
                </button>
              </div>

              {redditPostMsg && <div className="card-meta">{redditPostMsg}</div>}
            </div>
          )}

          {/* Status & Keyboard Legend Strip */}
          <div className="status-line">
            <span className={`status-message is-${statusNotice.tone}`}>
              {statusNotice.tone === 'warn' && <Lock size={13} strokeWidth={1.6} />}
              {statusNotice.tone === 'good' && <Unlock size={13} strokeWidth={1.6} />}
              <span>{statusNotice.text}</span>
            </span>
            <span className="shortcut-strip">
              <span>
                <span className="keycap">1–{puzzle.dialCount}</span> Select
              </span>
              <span>
                <span className="keycap">Q</span>/<span className="keycap">E</span> Step
              </span>
              <span>
                <span className="keycap">Z</span> Undo
              </span>
              <span>
                <span className="keycap">H</span> Hint
              </span>
            </span>
          </div>
        </section>

        {/* Right Side Inspector Column */}
        <aside className="inspector-column" aria-label="Vault telemetry and modes">
          {/* Card 1: Dial Coupling Matrix */}
          <div className="side-card">
            <div className="card-header">
              <h2 className="card-title">Coupling matrix</h2>
              <span className="card-meta tabular">
                {puzzle.dialCount} dials · {puzzle.tier}
              </span>
            </div>
            <div className="dial-list" role="listbox" aria-label="Select tumbler dial">
              {puzzle.dials.map((dial) => {
                const notch = notches[dial.id] ?? 0;
                const aligned = notch === 0;
                const unlocked = isDialUnlocked(puzzle.dials, notches, dial.id);
                const selected = dial.id === selectedSpec.id;
                return (
                  <button
                    key={dial.code}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`dial-row ${selected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedDial(dial.id)}
                    onMouseEnter={() => setHoveredDial(dial.id)}
                    onMouseLeave={() => setHoveredDial(null)}
                  >
                    <span className="dial-code-cell">
                      <span
                        className={`status-dot ${
                          !unlocked ? 'is-locked' : aligned ? 'is-aligned' : ''
                        }`}
                      />
                      {dial.code}
                    </span>
                    <span className={`notch-badge ${aligned ? 'is-aligned' : ''}`}>{notch}</span>
                    <span className="coupling-chips">
                      {dial.couplings.map((c) => (
                        <span
                          key={`${dial.id}-${c.target}`}
                          className={`link-tag ${c.ratio === 1 ? 'is-pos' : 'is-neg'}`}
                        >
                          D{c.target + 1} {c.ratio === 1 ? '+1' : '-1'}
                        </span>
                      ))}
                    </span>
                    <span
                      className={`gate-meta ${
                        dial.lockGate === null
                          ? ''
                          : unlocked
                            ? 'is-open'
                            : 'is-locked'
                      }`}
                    >
                      {dial.lockGate === null
                        ? 'Direct'
                        : unlocked
                          ? `Open`
                          : `Gate D${dial.lockGate + 1}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Card 2: Contextual Mode Panel (Daily Stats+Leaderboard / 7-Day Archive / Practice) */}
          {activeMode === 'daily' && (
            <div className="side-card">
              <div className="card-header">
                <h2 className="card-title">Daily telemetry</h2>
                <span className="card-meta tabular">{activeDateKey} UTC</span>
              </div>

              <div className="stats-mini-grid">
                <div className="mini-stat">
                  <span className="mini-stat-label">Clears</span>
                  <span className="mini-stat-val tabular">{stats.totalClears}</span>
                </div>
                <div className="mini-stat">
                  <span className="mini-stat-label">Avg moves</span>
                  <span className="mini-stat-val tabular">
                    {stats.totalClears > 0 ? stats.avgMoves.toFixed(1) : '—'}
                  </span>
                </div>
                <div className="mini-stat">
                  <span className="mini-stat-label">Streak</span>
                  <span className="mini-stat-val tabular">{streak}d</span>
                </div>
              </div>

              <div className="card-header">
                <h3 className="card-title">Leaderboard</h3>
                <span className="card-meta">
                  {serverMode === 'devvit' ? 'Subreddit Redis' : 'Local session'}
                </span>
              </div>

              {leaderboard.length === 0 ? (
                <div className="empty-note">
                  Clear today&apos;s vault to record the first verified run on the board
                </div>
              ) : (
                <div className="lb-list">
                  <div className="lb-row is-header">
                    <span>#</span>
                    <span>Player</span>
                    <span className="lb-num">Moves</span>
                    <span className="lb-num">Time</span>
                    <span className="lb-num">Tier</span>
                  </div>
                  {leaderboard.slice(0, 6).map((entry, idx) => (
                    <div
                      key={`${entry.username}-${idx}`}
                      className={`lb-row ${entry.username === username ? 'is-self' : ''}`}
                    >
                      <span className="tabular">{idx + 1}</span>
                      <span className="lb-user">u/{entry.username}</span>
                      <span className="lb-num">{entry.movesUsed}</span>
                      <span className="lb-num">{formatDuration(entry.elapsedSec)}</span>
                      <span className="lb-num">{entry.tier}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeMode === 'archive' && (
            <div className="side-card">
              <div className="card-header">
                <h2 className="card-title">7-day UTC archive</h2>
                <span className="card-meta tabular">7 vaults</span>
              </div>
              <div className="archive-list">
                {archiveDates.map((dKey, idx) => {
                  const tier = getTierForDate(dKey);
                  const cleared = archiveClears[dKey];
                  const isCurrent = dKey === activeDateKey;
                  return (
                    <button
                      key={dKey}
                      type="button"
                      className={`archive-row ${isCurrent ? 'is-active' : ''}`}
                      onClick={() => loadDailyDate(dKey)}
                    >
                      <span className="archive-left">
                        <span className="archive-date">{dKey}</span>
                        <span className="archive-tier">
                          {idx === 0 ? 'Today' : tier}
                        </span>
                      </span>
                      <span className={`archive-status ${cleared ? 'is-cleared' : ''}`}>
                        {cleared ? `${cleared.tier} (${cleared.movesUsed}m)` : tier}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeMode === 'practice' && (
            <div className="side-card">
              <div className="card-header">
                <h2 className="card-title">Practice generator</h2>
                <span className="card-meta">BFS verified</span>
              </div>
              <div className="practice-controls">
                <div className="tier-picker" role="group" aria-label="Vault difficulty tier">
                  {(['Standard', 'Precision', 'Master'] as VaultTier[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`tier-btn ${practiceTier === t ? 'is-active' : ''}`}
                      onClick={() => handleStartPractice(practiceSeedInput, t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <div className="seed-row">
                  <input
                    type="text"
                    className="seed-input"
                    value={practiceSeedInput}
                    aria-label="Practice seed code"
                    onChange={(e) => setPracticeSeedInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleStartPractice(practiceSeedInput, practiceTier);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleStartPractice(practiceSeedInput, practiceTier)}
                  >
                    Load
                  </button>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleStartPractice(randomPracticeSeed(), practiceTier)}
                >
                  <Shuffle size={15} strokeWidth={1.6} />
                  <span>New random vault</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
};
