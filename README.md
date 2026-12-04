# VectorLock Daily

**Deterministic Coupled Tumbler-Dial & Pin-Vector Cryptographic Vault Puzzle for Reddit Devvit**

Built for the **Reddit Daily Games Hackathon** (`@devvit/web@0.15.6`).

- **Live Playable Demo:** https://cocvn157.github.io/vectorlock-devvit/
- **HD Gameplay Walkthrough Video:** https://cdn.jsdelivr.net/gh/cocvn157/vectorlock-devvit@media/vectorlock-demo.mp4
- **Repository:** https://github.com/cocvn157/vectorlock-devvit

![VectorLock Daily — 5-Dial Precision Vault Schematic](demo/screenshot.png)

---

## Game Mechanics

Every UTC day generates a deterministic **4-dial or 5-dial mechanical vault** (`FNV-1a` + `Mulberry32`) where every player on Reddit receives the exact same tumbler layout and starting notches:

1. **6-Sector Mechanical Tumblers (`0–5`):** Each dial sits on one of 6 angular sectors (`0` = `12:00` Master Keyway, `1–5` = 60° steps). Align **all dials simultaneously to `0`** to unlock the vault.
2. **Directional Gear Couplings (`+1` / `-1`):** Stepping any dial clockwise (`+1`) or counter-clockwise (`-1`) also drives 1–2 linked neighbor dials along visible curved linkages:
   - **Steel-blue `+1` arc:** co-rotates in the same direction.
   - **Copper `-1` arc:** counter-rotates in the opposite direction.
3. **Mechanical Interlock Detent Pins (`Gate`):** Vault core dials carry a physical detent pin linked to a prerequisite gate dial (`Gate Dk=0`). While the gate dial sits off `0`, the gated dial is pinned and cannot be directly actuated; once its gate hits `0`, the detent pin retracts to `Open`.
4. **Mathematically Proven Deadlock-Free & Optimal Par (`4–9` moves):**
   - Every generated topology enforces the strict local reversibility invariant (`lockGate(k) ∉ {k} ∪ couplings(k)`), guaranteeing that every legal turn has an exact legal inverse and players can never get permanently soft-locked.
   - An exact Breadth-First Search (`BFS`) over the full state graph (`6^4 = 1,296` or `6^5 = 7,776` states in `<2ms`) computes the exact shortest-move `optimalPar` (`4–9`), guarantees that every optimal solution genuinely requires unlocking and stepping at least one gated dial, and powers 1-step `Hint (H)` from any board state.
5. **Weekly Difficulty Cadence, 7-Day UTC Archive & Practice Generator:**
   - **Mon–Wed:** `Standard` (`4` dials, `1` interlock gate, par `4–7`)
   - **Thu–Sat:** `Precision` (`5` dials, `1` interlock gate, par `5–8`)
   - **Sun:** `Master` (`5` dials, `2` cascaded/dual interlock gates, par `6–9`)
   - **Ratings:** `Gold` (exact par, 0 hints), `Silver` (within par + 2 or par with hints), `Bronze` (cleared).
   - **Spoiler-Free Reddit Share Cards:** Posts clean alignment progression glyphs (`■`/`□`) without leaking dial IDs or rotation directions.

---

## Controls

| Input | Action |
| --- | --- |
| Click dial or `1`–`5` | Select tumbler dial (`D1`–`D5`) |
| `Q` / `ArrowLeft` / `-` button | Rotate selected dial counter-clockwise (`-1`) |
| `E` / `ArrowRight` / `+` button | Rotate selected dial clockwise (`+1`) |
| `Z` | Undo last move |
| `R` | Reset vault to initial notches |
| `H` | Exact BFS 1-step optimal hint |

---

## Architecture

```text
src/
├── shared/
│   └── lockEngine.ts          # Deterministic FNV-1a/Mulberry32 generator, exact BFS solver, hints, share cards
├── server/
│   ├── app.ts                 # Express API (/api/init, /api/submit-clear, /api/daily-stats, /api/share-comment, Devvit hooks)
│   └── index.ts               # @devvit/web/server runtime bootstrap (Redis + Reddit API)
└── client/
    ├── main.tsx               # Bundled @fontsource/ibm-plex-sans + ibm-plex-mono entrypoint
    ├── App.tsx                # Workbench, Daily / 7-Day Archive / Practice modes, keyboard & state controller
    ├── api.ts                 # Dual-mode Devvit Redis client with zero-404 standalone localStorage fallback
    ├── sound.ts               # Web Audio mechanical tumbler escapement, detent thud, and vault release cues
    ├── styles.css             # Warm drafting-vellum mechanical blueprint design system
    └── components/
        └── VaultSchematic.tsx # Interactive precision SVG tumbler schematic with live linkage arcs & hover previews
tests/
├── lockEngine.test.ts         # 49 unit & invariant tests (21-day BFS verification, cascade gates, deadlock recovery)
└── server.test.ts             # 15 HTTP integration tests (Redis streaks, leaderboards, flair, anti-spoof clamping)
```

---

## Local Development & Verification

```powershell
npm.cmd install
npx.cmd tsc --noEmit
npx.cmd vitest run
npm.cmd run build
npm.cmd run dev
```

For Reddit Devvit deployment:

```powershell
npx.cmd devvit login
npm.cmd run build
npx.cmd devvit upload
npx.cmd devvit playtest <your-test-subreddit>
```

---

## License

MIT — see [LICENSE](LICENSE).
