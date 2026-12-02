# Architecture

## Stack
- Bun (runtime, package manager, test runner, SQLite), TypeScript strict, React + Vite for the UI, Hono on Bun for the API, SQLite through `bun:sqlite`, tests with `bun test` (UI tests render React in a happy-dom DOM that `bunfig.toml` preloads), type check with `tsc --noEmit`.
- Why: the bootcamp's supported stack, with the same commands on Windows, macOS and Linux. It is already scaffolded from the kit's `stack/` folder, so Phase 1 does not scaffold.

## How it runs
- Install: `bun install`
- Develop: `bun run dev` (Vite dev server for the UI, with the API server beside it)
- Start (production mode): `bun run start` builds the UI, then runs one Bun process serving the API and the built UI, reading the port from `PORT` (default 3030), bound to `127.0.0.1`
- Build the UI: `bun run build` (into `dist/`)
- Health: `GET /health` answers `200 ok` once the app is ready
- Test everything: `bun run check` (`tsc --noEmit`, then `bun test`). CI runs exactly this.
- The bet's command: `bun run stats`

## Shape
- Browser UI -> HTTP API under `/api` -> markdown files and one SQLite file.
- `src/server/app.ts`: the API routes under `/api`, plus `/health`.
- `src/server/db.ts`: the SQLite file and its tables (schema changes are additive), and `EVENT_TYPES`, the one list of event names the server writes and `bun run stats` reads.
- `src/server/notes.ts` (new in Phase 1): reads, searches and appends markdown note files, and owns the 7-day "old" rule (`isOld`). The only code that touches the notes folder.
- `src/server/main.ts`: production entry; reads `PORT` and `DATA_DIR` (default `data/`).
- `src/web/`: the React UI. `App.tsx` is the home screen: today's daily note with the capture box, search, and the opened-note panel. Clicking a search result opens that note in the panel through `GET /api/notes/:id`, which also records `old_note_opened` when the note is old; Close returns focus to the result. The rules behind each part live in React-free modules beside it (`capture.ts`, `search.ts`, `open.ts`) so `bun test` covers them.
- `scripts/stats.ts`: the bet's command. `scripts/dev.ts`: the dev servers.
- Tests are `*.test.ts` (`*.test.tsx` for UI) beside the code.

## Data
- **Notes are markdown files**, the source of truth, under `<DATA_DIR>/notes/`.
  - A daily note is `YYYY-MM-DD.md` (local date), starting with `# YYYY-MM-DD`. Each capture appends one line: `- HH:MM <text>` (local time).
  - A titled note (Phase 4) is `<Title>.md`, with characters that are invalid in file names on Windows, macOS or Linux replaced by `-`. It starts with `# <Title>`.
  - Search reads the note files on every query (no index): a note's id is its file name without `.md`, and a line matches when it contains the word, ignoring case. About 10 ms for 1,000 notes. Anything that lists notes reads the files that exist, never the today-note reader.
  - A note's created date: the date in a daily note's name; for a titled note, the date it was first created, recorded in SQLite.
- **SQLite at `<DATA_DIR>/app.db`**, created on first start, never committed. Holds:
  - Events: `note_captured` and `old_note_opened` (the note's id and the local date). `bun run stats` reads only these.
  - Phase 4: links between notes, derived from `[[...]]` in the files and rebuildable from them.
- "Old" means a note created more than 7 days before the day it is opened. `old_note_opened` is written at most once per note per day.
- Resurfacing (Phase 3) picks 3 old notes at random with the local date as the seed, so the list is stable all day and across restarts.

## `bun run stats` output
Prints, for the 14 local days ending today:
```
date        captured  old_opened
2026-10-30  0         0
...
2026-11-12  3         1
captured total=<n> avg_per_day=<x.x> days_with_any=<d>/14
old_opened total=<n> days_with_any=<d>/14
```
With no data (or no database file yet), it prints 14 zero rows and zero totals, and exits 0.

## Boundaries
- Local only: the server binds to `127.0.0.1`, no auth because it is single user on localhost.
- No outside network calls in this release. No API keys are needed; `.env.example` exists for the later optional `ANTHROPIC_API_KEY`.
- The app never deletes or rewrites a note file. Writes are appends, or creating a new file.
- Path safety: note names from the browser are never used as paths directly; `src/server/notes.ts` resolves them and refuses anything outside `<DATA_DIR>/notes/`.

## Decisions deferred
- Search ranking beyond "contains the word": settle when search results exceed one screen in real use.
- A search index: add one if a search over the real notes takes more than ~200 ms. Until then search reads the files on each query, so edits made in a text editor, with the app running or not, are found without watching the folder.
- Asking notes with an AI model: a later release, using the Anthropic SDK with `ANTHROPIC_API_KEY`, and a fake in tests.
