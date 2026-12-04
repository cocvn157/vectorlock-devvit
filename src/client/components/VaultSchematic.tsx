import React from 'react';
import {
  isDialUnlocked,
  type DialDirection,
  type LockMove,
  type LockPuzzle,
} from '../../shared/lockEngine.js';

interface Point {
  x: number;
  y: number;
}

const LAYOUT_4: readonly Point[] = [
  { x: 184, y: 102 },
  { x: 456, y: 102 },
  { x: 184, y: 244 },
  { x: 456, y: 244 },
];

const LAYOUT_5: readonly Point[] = [
  { x: 132, y: 112 },
  { x: 320, y: 82 },
  { x: 508, y: 112 },
  { x: 214, y: 246 },
  { x: 426, y: 246 },
];

const DIAL_RADIUS = 46;
const ROTOR_RADIUS = 35;
const VIEW_W = 640;
const VIEW_H = 332;

interface VaultSchematicProps {
  puzzle: LockPuzzle;
  notches: readonly number[];
  visualAngles: readonly number[];
  selectedDial: number;
  hoveredDial: number | null;
  previewDeltas: readonly number[] | null;
  hintMove: LockMove | null;
  isSolved: boolean;
  onSelectDial: (dialIndex: number) => void;
  onHoverDial: (dialIndex: number | null) => void;
  onStepDial: (dialIndex: number, dir: DialDirection) => void;
}

function distToPoint(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function computeCurvedArc(
  from: Point,
  to: Point,
  allCenters: readonly Point[],
  fromIdx: number,
  toIdx: number,
  baseBow = 34
): { path: string; mid: Point; endAngleDeg: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;

  // Perpendicular unit vector
  const px = -uy;
  const py = ux;

  // Pick bend direction that avoids colliding with any other dial center
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;

  const evaluateSide = (sign: number, bow: number) => {
    const cx = mx + px * sign * bow;
    const cy = my + py * sign * bow;
    // Quadratic midpoint at t = 0.5
    const qx = 0.25 * from.x + 0.5 * cx + 0.25 * to.x;
    const qy = 0.25 * from.y + 0.5 * cy + 0.25 * to.y;
    let minClearance = 9999;
    for (let i = 0; i < allCenters.length; i++) {
      if (i === fromIdx || i === toIdx) continue;
      const d = distToPoint(qx, qy, allCenters[i].x, allCenters[i].y);
      if (d < minClearance) minClearance = d;
    }
    // Keep comfortably inside viewBox margins
    const marginPenalty =
      qx < 32 || qx > VIEW_W - 32 || qy < 24 || qy > VIEW_H - 24 ? -120 : 0;
    return { cx, cy, qx, qy, score: minClearance + marginPenalty };
  };

  // Prefer deterministic tie-break when clearances are equal
  const pos = evaluateSide(1, baseBow);
  const neg = evaluateSide(-1, baseBow);
  let chosen = pos.score >= neg.score ? pos : neg;
  if (chosen.score < DIAL_RADIUS + 26) {
    const posWide = evaluateSide(1, baseBow + 38);
    const negWide = evaluateSide(-1, baseBow + 38);
    chosen = posWide.score >= negWide.score ? posWide : negWide;
  }

  // Trim endpoints cleanly to outside the bezel rings
  const startVecX = chosen.cx - from.x;
  const startVecY = chosen.cy - from.y;
  const startLen = Math.hypot(startVecX, startVecY) || 1;
  const sx = from.x + (startVecX / startLen) * (DIAL_RADIUS + 6);
  const sy = from.y + (startVecY / startLen) * (DIAL_RADIUS + 6);

  const endVecX = to.x - chosen.cx;
  const endVecY = to.y - chosen.cy;
  const endLen = Math.hypot(endVecX, endVecY) || 1;
  const ex = to.x - (endVecX / endLen) * (DIAL_RADIUS + 11);
  const ey = to.y - (endVecY / endLen) * (DIAL_RADIUS + 11);

  const midX = 0.25 * sx + 0.5 * chosen.cx + 0.25 * ex;
  const midY = 0.25 * sy + 0.5 * chosen.cy + 0.25 * ey;
  const endAngleDeg = (Math.atan2(endVecY, endVecX) * 180) / Math.PI;

  return {
    path: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${chosen.cx.toFixed(1)} ${chosen.cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    mid: { x: midX, y: midY },
    endAngleDeg,
  };
}

export const VaultSchematic: React.FC<VaultSchematicProps> = ({
  puzzle,
  notches,
  visualAngles,
  selectedDial,
  hoveredDial,
  previewDeltas,
  hintMove,
  isSolved,
  onSelectDial,
  onHoverDial,
  onStepDial,
}) => {
  const centers = puzzle.dialCount === 4 ? LAYOUT_4 : LAYOUT_5;
  const focusDial = hoveredDial !== null ? hoveredDial : selectedDial;

  // Build list of coupling edges
  const couplingEdges: Array<{
    fromIdx: number;
    toIdx: number;
    ratio: 1 | -1;
    isActive: boolean;
  }> = [];

  for (const dial of puzzle.dials) {
    for (const link of dial.couplings) {
      couplingEdges.push({
        fromIdx: dial.id,
        toIdx: link.target,
        ratio: link.ratio,
        isActive: dial.id === focusDial,
      });
    }
  }

  // Sort inactive edges first so active coupling arcs sit crisply on top
  couplingEdges.sort((a, b) => Number(a.isActive) - Number(b.isActive));

  return (
    <div className="schematic-frame" role="region" aria-label="Vault tumbler schematic">
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="vault-svg"
        role="img"
        aria-label={`VectorLock ${puzzle.dialCount}-dial mechanical vault schematic`}
      >
        <defs>
          <pattern id="draftingGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="rgba(24, 24, 27, 0.045)"
              strokeWidth="1"
            />
          </pattern>
        </defs>

        {/* Drafting vellum grid background */}
        <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="#FAF9F5" rx="10" />
        <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="url(#draftingGrid)" rx="10" />

        {/* Subtle chassis alignment crosshairs */}
        <g stroke="rgba(24, 24, 27, 0.14)" strokeWidth="1" fill="none">
          <path d="M 16 24 V 14 H 26" />
          <path d="M 624 24 V 14 H 614" />
          <path d="M 16 308 V 318 H 26" />
          <path d="M 624 308 V 318 H 614" />
        </g>

        {/* Master 12:00 keyway reference legend */}
        <g className="schematic-legend-inline" transform="translate(22, 18)">
          <polygon points="6,1 11,9 1,9" fill={isSolved ? '#15803D' : '#CA8A04'} />
          <text x="17" y="9" className="svg-meta-text">
            {isSolved ? 'All keyways seated at 0' : 'Align all notches to 12:00 keyway (0)'}
          </text>
        </g>

        {/* Legend for coupling ratios (top right) */}
        <g transform="translate(442, 18)">
          <line x1="0" y1="5" x2="18" y2="5" stroke="#0369A1" strokeWidth="2.2" />
          <text x="24" y="9" className="svg-meta-text">
            +1 co-rotate
          </text>
          <line x1="100" y1="5" x2="118" y2="5" stroke="#B45309" strokeWidth="2.2" />
          <text x="124" y="9" className="svg-meta-text">
            -1 reverse
          </text>
        </g>

        {/* Layer 1: Interlock Gate Conduits (dashed brass lines from gate dial to gated dial) */}
        {puzzle.dials.map((dial) => {
          if (dial.lockGate === null) return null;
          const gateIdx = dial.lockGate;
          const from = centers[gateIdx];
          const to = centers[dial.id];
          const unlocked = isDialUnlocked(puzzle.dials, notches, dial.id);
          const geom = computeCurvedArc(from, to, centers, gateIdx, dial.id, 52);

          return (
            <g key={`gate-${gateIdx}-${dial.id}`} className="gate-conduit">
              <path
                d={geom.path}
                fill="none"
                stroke={unlocked ? 'rgba(21, 128, 61, 0.35)' : 'rgba(180, 83, 9, 0.65)'}
                strokeWidth={unlocked ? 1.5 : 2}
                strokeDasharray="5 4"
              />
              <g transform={`translate(${geom.mid.x.toFixed(1)}, ${geom.mid.y.toFixed(1)})`}>
                <rect
                  x="-31"
                  y="-10"
                  width="62"
                  height="20"
                  rx="6"
                  fill={unlocked ? '#F0FDF4' : '#FEF3C7'}
                  stroke={unlocked ? 'rgba(21, 128, 61, 0.35)' : 'rgba(180, 83, 9, 0.45)'}
                  strokeWidth="1"
                />
                <text
                  x="0"
                  y="3.5"
                  textAnchor="middle"
                  className="svg-gate-label"
                  fill={unlocked ? '#15803D' : '#92400E'}
                >
                  {unlocked ? `Open · D${gateIdx + 1}=0` : `Gate D${gateIdx + 1}=0`}
                </text>
              </g>
            </g>
          );
        })}

        {/* Layer 2: Gear Coupling Arcs */}
        {couplingEdges.map((edge) => {
          const from = centers[edge.fromIdx];
          const to = centers[edge.toIdx];
          const geom = computeCurvedArc(from, to, centers, edge.fromIdx, edge.toIdx, 30);
          const strokeColor = edge.isActive
            ? edge.ratio === 1
              ? '#0369A1'
              : '#B45309'
            : 'rgba(24, 24, 27, 0.12)';

          // Compute endpoint position for custom crisp chevron arrowhead
          const pathMatch = geom.path.match(/([-\d.]+)\s+([-\d.]+)$/);
          const ex = pathMatch ? Number(pathMatch[1]) : to.x;
          const ey = pathMatch ? Number(pathMatch[2]) : to.y;

          return (
            <g key={`edge-${edge.fromIdx}-${edge.toIdx}`}>
              <path
                d={geom.path}
                fill="none"
                stroke={strokeColor}
                strokeWidth={edge.isActive ? 2.4 : 1.25}
                strokeLinecap="round"
                className="coupling-arc-path"
              />
              {edge.isActive && (
                <>
                  <g
                    transform={`translate(${ex.toFixed(1)}, ${ey.toFixed(1)}) rotate(${geom.endAngleDeg.toFixed(1)})`}
                  >
                    <path
                      d="M -7 -4.5 L 1 0 L -7 4.5"
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                  <g transform={`translate(${geom.mid.x.toFixed(1)}, ${geom.mid.y.toFixed(1)})`}>
                    <rect
                      x="-14"
                      y="-10"
                      width="28"
                      height="20"
                      rx="6"
                      fill="#FFFFFF"
                      stroke={strokeColor}
                      strokeWidth="1.4"
                    />
                    <text
                      x="0"
                      y="3.8"
                      textAnchor="middle"
                      className="svg-ratio-pill"
                      fill={strokeColor}
                    >
                      {edge.ratio === 1 ? '+1' : '-1'}
                    </text>
                  </g>
                </>
              )}
            </g>
          );
        })}

        {/* Layer 3: Precision Mechanical Tumbler Dials */}
        {puzzle.dials.map((dial) => {
          const pos = centers[dial.id];
          const notch = notches[dial.id] ?? 0;
          const angle = visualAngles[dial.id] ?? notch * 60;
          const isAligned = notch === 0;
          const unlocked = isDialUnlocked(puzzle.dials, notches, dial.id);
          const isSelected = selectedDial === dial.id;
          const isHinted = hintMove !== null && hintMove.dial === dial.id;
          const delta = previewDeltas ? previewDeltas[dial.id] : 0;

          return (
            <g
              key={dial.code}
              transform={`translate(${pos.x}, ${pos.y})`}
              className={`dial-node ${unlocked ? 'is-unlocked' : 'is-locked'} ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectDial(dial.id)}
              onMouseEnter={() => onHoverDial(dial.id)}
              onMouseLeave={() => onHoverDial(null)}
              role="button"
              tabIndex={0}
              aria-label={`${dial.code} ${dial.label}, notch ${notch} of 5, ${unlocked ? 'unlocked' : `locked until D${(dial.lockGate ?? 0) + 1} equals 0`}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectDial(dial.id);
                }
              }}
            >
              {/* Selection halo ring (hairline steel-blue, no glow) */}
              {isSelected && (
                <circle
                  cx="0"
                  cy="0"
                  r={DIAL_RADIUS + 6}
                  fill="none"
                  stroke="#0369A1"
                  strokeWidth="2"
                  strokeDasharray={unlocked ? undefined : '4 3'}
                />
              )}

              {/* Hint callout ring */}
              {isHinted && (
                <circle
                  cx="0"
                  cy="0"
                  r={DIAL_RADIUS + 11}
                  fill="none"
                  stroke="#0369A1"
                  strokeWidth="1.6"
                  strokeDasharray="6 3"
                />
              )}

              {/* Fixed outer machined bezel */}
              <circle
                cx="0"
                cy="0"
                r={DIAL_RADIUS}
                fill={isAligned ? '#FEFCE8' : '#FFFFFF'}
                stroke={
                  isSolved
                    ? '#15803D'
                    : isAligned
                      ? '#CA8A04'
                      : isSelected
                        ? '#0369A1'
                        : 'rgba(24, 24, 27, 0.24)'
                }
                strokeWidth={isAligned || isSelected ? 2 : 1.5}
              />

              {/* 12:00 Master Keyway Notch Index Triangle */}
              <polygon
                points="0,-53 5,-44 -5,-44"
                fill={isSolved ? '#15803D' : isAligned ? '#CA8A04' : '#71717A'}
              />

              {/* Six radial sector ticks (0..5) */}
              {[0, 1, 2, 3, 4, 5].map((sector) => {
                const rad = ((sector * 60 - 90) * Math.PI) / 180;
                const ix = Math.cos(rad) * (DIAL_RADIUS - 7);
                const iy = Math.sin(rad) * (DIAL_RADIUS - 7);
                const ox = Math.cos(rad) * (DIAL_RADIUS - 1);
                const oy = Math.sin(rad) * (DIAL_RADIUS - 1);
                return (
                  <line
                    key={sector}
                    x1={ix.toFixed(1)}
                    y1={iy.toFixed(1)}
                    x2={ox.toFixed(1)}
                    y2={oy.toFixed(1)}
                    stroke={sector === 0 ? '#A16207' : 'rgba(24, 24, 27, 0.22)'}
                    strokeWidth={sector === 0 ? 2 : 1.1}
                  />
                );
              })}

              {/* Rotating inner tumbler rotor (smooth cumulative angle) */}
              <g
                className="dial-rotor"
                style={{
                  transform: `rotate(${angle}deg)`,
                }}
              >
                <circle
                  cx="0"
                  cy="0"
                  r={ROTOR_RADIUS - 6}
                  fill={unlocked ? '#F4F3EE' : '#EAE7DC'}
                  stroke="rgba(24, 24, 27, 0.18)"
                  strokeWidth="1.2"
                />
                {/* Machined internal concentric groove */}
                <circle
                  cx="0"
                  cy="0"
                  r={ROTOR_RADIUS - 14}
                  fill="none"
                  stroke="rgba(24, 24, 27, 0.09)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                {/* Tumbler keyway pointer pin pointing to current sector */}
                <line
                  x1="0"
                  y1="-14"
                  x2="0"
                  y2={-(ROTOR_RADIUS - 4)}
                  stroke={isSolved ? '#15803D' : isAligned ? '#CA8A04' : '#0369A1'}
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <circle
                  cx="0"
                  cy={-(ROTOR_RADIUS - 6)}
                  r="3.2"
                  fill={isSolved ? '#15803D' : isAligned ? '#CA8A04' : '#0369A1'}
                />
              </g>

              {/* Stationary center hub readout (always upright!) */}
              <circle
                cx="0"
                cy="0"
                r="17"
                fill="#FFFFFF"
                stroke={isAligned ? 'rgba(202, 138, 4, 0.45)' : 'rgba(24, 24, 27, 0.16)'}
                strokeWidth="1.2"
              />
              <text x="0" y="-1.5" textAnchor="middle" className="svg-dial-code">
                {dial.code}
              </text>
              <text
                x="0"
                y="11"
                textAnchor="middle"
                className="svg-dial-notch"
                fill={isAligned ? '#A16207' : '#52525B'}
              >
                {notch}
              </text>

              {/* Interlock Detent Pin Clamp (visible at bottom of dial when gated & locked) */}
              {dial.lockGate !== null && (
                <g
                  className={`detent-pin ${unlocked ? 'is-retracted' : 'is-engaged'}`}
                  transform={unlocked ? 'translate(0, 56)' : 'translate(0, 44)'}
                >
                  <rect
                    x="-24"
                    y="-8"
                    width="48"
                    height="16"
                    rx="4"
                    fill={unlocked ? '#F0FDF4' : '#FEF3C7'}
                    stroke={unlocked ? '#15803D' : '#B45309'}
                    strokeWidth="1.2"
                  />
                  <text
                    x="0"
                    y="3.5"
                    textAnchor="middle"
                    className="svg-pin-text"
                    fill={unlocked ? '#15803D' : '#92400E'}
                  >
                    {unlocked ? 'Open' : 'Locked'}
                  </text>
                </g>
              )}

              {/* Live preview delta pill when hovering CCW / CW actuator */}
              {delta !== 0 && (
                <g transform="translate(40, -38)">
                  <rect
                    x="-14"
                    y="-10"
                    width="28"
                    height="20"
                    rx="6"
                    fill={delta > 0 ? '#0369A1' : '#B45309'}
                  />
                  <text x="0" y="3.5" textAnchor="middle" className="svg-delta-preview">
                    {delta > 0 ? '+1' : '-1'}
                  </text>
                </g>
              )}

              {/* Hint direction badge */}
              {isHinted && hintMove && (
                <g transform="translate(-44, -40)">
                  <rect x="-20" y="-10" width="40" height="20" rx="6" fill="#18181B" />
                  <text x="0" y="3.5" textAnchor="middle" className="svg-delta-preview">
                    {hintMove.dir === 1 ? 'CW' : 'CCW'}
                  </text>
                </g>
              )}

              {/* Direct quick-turn micro-triggers on the selected unlocked dial */}
              {isSelected && unlocked && !isSolved && (
                <g className="quick-turn-triggers">
                  <g
                    transform="translate(-62, 0)"
                    className="svg-step-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStepDial(dial.id, -1);
                    }}
                  >
                    <circle
                      cx="0"
                      cy="0"
                      r="12"
                      fill="#FFFFFF"
                      stroke="rgba(24, 24, 27, 0.24)"
                      strokeWidth="1.3"
                    />
                    <text x="0" y="4" textAnchor="middle" className="svg-step-glyph">
                      -
                    </text>
                  </g>
                  <g
                    transform="translate(62, 0)"
                    className="svg-step-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStepDial(dial.id, 1);
                    }}
                  >
                    <circle
                      cx="0"
                      cy="0"
                      r="12"
                      fill="#0369A1"
                      stroke="#0369A1"
                      strokeWidth="1.3"
                    />
                    <text
                      x="0"
                      y="4"
                      textAnchor="middle"
                      className="svg-step-glyph"
                      fill="#FFFFFF"
                    >
                      +
                    </text>
                  </g>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
