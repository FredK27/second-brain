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
- Test everything: `bun run check` (`tsc --noEmit`, then `bun test`, whose `src/server/main.test.ts` builds the UI and starts the production server against it). CI runs exactly this.
- The bet's command: `bun run stats`

## Shape
- Browser UI -> HTTP API under `/api` -> markdown files and one SQLite file.
- `src/server/app.ts`: the API routes under `/api`, plus `/health`.
- `src/server/habit.ts`: the capture habit from `note_captured` events: today's count (`countEvents` for the local date, as `bun run stats` counts `captured`) and the streak, the days in a row back from today with a capture (today counts once it has one; until then the streak counts up to yesterday). It owns `lastDays`, the DST-safe walk back over local days that `bun run stats` also uses. `GET /api/habit` answers `{ today, streak }`.
- `src/server/db.ts`: the SQLite file and its tables (schema changes are additive), and `EVENT_TYPES`, the one list of event names the server writes and `bun run stats` reads.
- `src/server/notes.ts` (new in Phase 1): reads, searches and appends markdown note files, creates titled notes and finds backlinks, owns the 7-day "old" rule (`isOld`) and the titled-note file-name rule (`noteIdForTitle`), and picks the day's resurfaced notes. The only code that touches the notes folder.
- `src/links.ts`: the `[[...]]` link rule, pure and import-free, shared by the server (backlinks) and the UI (rendering links).
- `src/match.ts`: the search match rule (a line contains the trimmed query, ignoring case), pure and import-free, shared by the server (search) and the UI (marking the searched word in result lines).
- `src/server/main.ts`: production entry; reads `PORT` and `DATA_DIR` (default `data/`).
- `src/web/`: the React UI. `App.tsx` is the home screen: today's daily note (reloaded at local midnight and on focus or visibility; a reload that fails says so until one succeeds, and a reload answered after a capture never replaces it) with the capture box (which writes into the opened note when one is open, and into today's daily note otherwise), the line under it, `Today: N captured · Streak: M days`, from `GET /api/habit` (asked again after each capture, at local midnight, and on focus or visibility), the day's old notes (reloaded when the local date has changed: at local midnight, on focus, visibility or a capture that rolls today's note over), search, and the opened-note panel. Rollover: `day.ts` holds one timer set for the next local midnight, set again after it fires, so today's note, the habit line and the old notes change while the page stays open and nothing polls; a machine asleep at midnight rolls over on the next focus or visibility. Clicking an old note, a search result, a backlink or a `[[link]]` (in today's note or the opened one) opens that note in the panel through `GET /api/notes/:id`, which answers the note with its backlinks and records `old_note_opened` when the note is old; a link first calls `POST /api/notes` with its title, which creates the titled note when it is missing (never overwriting) and answers its id as spelled on disk. Search says how many notes match and lists the first page, with each occurrence of the searched word in a result's lines marked; Show more adds the next page and moves focus to its first result. Close returns focus to the search result that opened the note, or to the search box. The rules behind each part live in React-free modules beside it (`capture.ts`, `day.ts`, `habit.ts`, `resurface.ts`, `search.ts`, `open.ts`, `today.ts`) so `bun test` covers them.
- `scripts/stats.ts`: the bet's command. `scripts/dev.ts`: the dev servers.
- Tests are `*.test.ts` (`*.test.tsx` for UI) beside the code.

## Data
- **Notes are markdown files**, the source of truth, under `<DATA_DIR>/notes/`.
  - A daily note is `YYYY-MM-DD.md` (local date), starting with `# YYYY-MM-DD`.
  - Each capture appends one line to the open note, or to today's daily note when none is open: `- HH:MM <text>` in today's daily note, and `- YYYY-MM-DD HH:MM <text>` in any other note (local date and time). The open note must exist; a capture never creates a titled note. A capture into a note that doesn't exist answers 404, naming the note, and writes and logs nothing. When a note's text doesn't end with a newline (after a hand edit), the capture starts on a new line; the existing text is never changed.
  - A titled note (Phase 4) is `<Title>.md`, with characters that are invalid in file names on Windows, macOS or Linux replaced by `-`. It starts with `# <Title>`, then a blank line and `Created <local date>`: the day the app created it.
  - Search reads the note files on every query (no index): a note's id is its file name without `.md`, and a line matches when it contains the word, ignoring case. About 10 ms for 1,000 notes. It answers one page of 20 notes, newest first by created date (notes of the same date by id), with how many notes match in all. A page with more after it answers `next`, a cursor for its last note's place in that order (its created date and id, `<YYYY-MM-DD>/<id>`); the next page is asked for with it as `before`, so a note captured between pages never shifts or repeats one, even if the last note shown has since changed or gone. `before` is only compared with these cursors, never used as a path. Anything that lists notes reads the files that exist, never the today-note reader.
  - A link is `[[Title]]` on one line; it names the note whose id is its title under the file-name rule above, ignoring letter case (macOS and Windows treat `Bob Smith.md` and `bob smith.md` as one file, so the app does everywhere). A titled note is created only by following a link to it.
  - Backlinks read the note files on every open and every capture, as search does (no links table): a note's backlinks are the other notes with a link naming it, newest first by created date, as in search (a note linking to itself does not list itself). A capture answers the note written to with its backlinks as they are on disk then; when the notes folder can't be listed, the capture is still answered as saved, without them, and the open note keeps the ones it has.
  - A note file that search, backlinks or resurfacing can't read is skipped and logged on the server with its name and error. The search, note and old-note answers name it in `unreadable` (beside `hits`, beside `backlinks` when opening or capturing, or beside `notes` in `/api/resurfaced`), and the UI says some notes could not be read, next to the results that still show: the home screen's old notes are picked from the readable ones, and it says so under them. A notes folder that can't be listed still fails the request; a missing one has no notes. When today's daily note can't be read, `/api/today` answers it with no text, named in `unreadable`: the rest of the home screen loads and the UI says so, the file is left as it is, and a capture into it fails without writing. Any API request that fails on disk answers what failed, naming at most the note, never a path or a file-system message; the server log has the path and error.
  - A note's created date: the date in a daily note's name (its text never counts), and for a titled note the `Created YYYY-MM-DD` line the app writes under its heading when it creates it. A titled note without that line as its third line (made before the app recorded it, or by hand) has none and is never old; adding the line by hand opts it in. In search and backlinks a note with no created date sorts after every dated note. Resurfacing reads every note file for this, as search does.
- **SQLite at `<DATA_DIR>/app.db`**, created on first start, never committed. Holds:
  - Events: `note_captured` (the id of the note written to and the local date) and `old_note_opened` (the note's id and the local date). `bun run stats` reads only these.
- "Old" means a note created more than 7 days before the day it is opened. `old_note_opened` is written at most once per note per day.
- Resurfacing (Phase 3) ranks each old note by a hash of the local date and its id and shows the first 3: random, but seeded by the date, so the list is stable all day and across restarts. On odd days a set equal to a neighbouring day's is swapped for the next-ranked one, so with 5 or more old notes no two days in a row show the same 3.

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
- Path safety: note names from the browser are never used as paths directly; `src/server/notes.ts` only reads a note whose name it finds in the listing of `<DATA_DIR>/notes/`, and only creates files named by `noteIdForTitle`, which never holds a separator.

## Decisions deferred
- Search ranking beyond "contains the word": settle when search results exceed one screen in real use.
- A search index: add one if a search over the real notes takes more than ~200 ms. Until then search reads the files on each query, so edits made in a text editor, with the app running or not, are found without watching the folder.
- Asking notes with an AI model: a later release, using the Anthropic SDK with `ANTHROPIC_API_KEY`, and a fake in tests.
