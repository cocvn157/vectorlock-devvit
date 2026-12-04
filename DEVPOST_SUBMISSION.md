# VectorLock Daily — Devpost Submission Checklist

**Hackathon:** Reddit Daily Games Hackathon ($35,000 USD Prize Pool)  
**Deadline:** December 9, 2026 (09:00 VN)  
**Project Name:** VectorLock Daily (`vectorlock-devvit`)  
**GitHub Repo:** https://github.com/cocvn157/vectorlock-devvit  
**Live Playable Demo:** https://cocvn157.github.io/vectorlock-devvit/  
**Demo Video CDN:** https://cdn.jsdelivr.net/gh/cocvn157/vectorlock-devvit@media/vectorlock-demo.mp4

---

## Pre-Submission Verification Status

- **`devvit.json` (`v1` schema):** Configured for `@devvit/web@0.15.6` (`post.dir: "dist"`, `post.entrypoints.default.height: "tall"`, `server.dir: "dist-server"`, `server.entry: "index.cjs"`, `permissions: { redis: true, reddit: true }`, `triggers.onAppInstall: "/internal/on-app-install"`, `menu.items[0].endpoint: "/internal/menu/post-create"`).
- **Shared Mechanical Vault Engine (`src/shared/lockEngine.ts`):** Pure TypeScript deterministic 4-dial & 5-dial coupled tumbler-dial generator (`FNV-1a` + `Mulberry32`), directional gear coupling & interlock detent-pin evaluator (`evaluateLockState`), exact full-graph BFS shortest-move par solver (`solveLockBfs` guaranteeing `4..9` optimal moves, strict local reversibility with zero deadlocks, and proven interlock-gate engagement), 1-step exact hint (`getOptimalHint`), Gold/Silver/Bronze par ratings, and spoiler-free Reddit comment share card (`buildSpoilerFreeShareCard`).
- **Drafting-Vellum Vault UI (`src/client/`):** React 19 + Vite 6 + bundled `@fontsource/ibm-plex-sans` & `@fontsource/ibm-plex-mono` (`tabular-nums`) + `lucide-react` icons + interactive SVG precision tumbler schematic (`VaultSchematic.tsx`) with live curved `+1`/`-1` linkage arcs, hover delta previews, animated detent pin retraction, Web Audio mechanical cues, and Daily / 7-Day UTC Archive / Practice modes (`#F4F3EE`, `#FFFFFF`, `#18181B`, `#0369A1`, `#CA8A04`).
- **Devvit Server (`src/server/index.ts`, `src/server/app.ts`):** Express routes for `GET /api/init`, `POST /api/submit-clear`, `GET /api/daily-stats`, `POST /api/share-comment`, `POST /internal/on-app-install`, and `POST /internal/menu/post-create`.
- **Verification:** `npx.cmd tsc --noEmit` (`0` errors), `npx.cmd vitest run` (`64/64` tests passing across `lockEngine.test.ts` and `server.test.ts`), `npm.cmd run build` (clean `dist/` and `dist-server/index.cjs`), and headless Chrome QA (`1280×720` with exact `720px` above-the-fold fit & `390×844` mobile, `0` console/page errors, `0` horizontal overflow, `27.67s` HD `.mp4` walkthrough).

---

## Remaining Manual Steps (PowerShell)

Run inside `C:\Users\NITRO\.gemini\antigravity\scratch\reddit-vectorlock-devvit`:

### 1. Push Staged Local Branches (Once GitHub Auth Is Refreshed)
```powershell
gh auth login
git push -u origin main
git push -u origin gh-pages
git push -u origin media
```

### 2. Authenticate with Reddit Devvit CLI & Upload App
```powershell
npx.cmd devvit login
npm.cmd run build
npx.cmd devvit upload
```

### 3. Playtest in Your Test Subreddit (<200 subscribers)
```powershell
npx.cmd devvit playtest <your-test-subreddit>
```
1. Wait for Devvit to install `vectorlock-daily` on `r/<your-test-subreddit>`.
2. Open `https://www.reddit.com/r/<your-test-subreddit>/` — `onAppInstall` creates today's interactive post, or trigger **"Create VectorLock Daily Post"** from the subreddit moderator menu.
3. Solve a vault inside Reddit, verify **"Post to Reddit"**, and copy the Reddit Interactive Post URL for Devpost.

### 4. Submit on Devpost (Before December 9, 2026 09:00 VN)
- Attach the demo video (`https://cdn.jsdelivr.net/gh/cocvn157/vectorlock-devvit@media/vectorlock-demo.mp4` or upload to YouTube) and screenshot (`demo/screenshot.png`).
- Link the GitHub repo (`https://github.com/cocvn157/vectorlock-devvit`), live playable demo (`https://cocvn157.github.io/vectorlock-devvit/`), and Reddit Interactive Post URL.
