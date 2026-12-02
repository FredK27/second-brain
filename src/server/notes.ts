import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";

// The only code that touches the notes folder. Notes are plain markdown and the source of truth:
// this module reads notes, and only creates a note or appends to one, never rewrites or deletes.
// A note name from the browser is never used as a path directly: readNote refuses any name that
// resolves outside the notes folder.

const pad = (n: number) => String(n).padStart(2, "0");

/** The local date as YYYY-MM-DD. Not toISOString(): that is UTC, and a day is the owner's day. */
export function localDate(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The local time as HH:MM. */
export function localTime(now: Date): string {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function dailyNotePath(notesDir: string, date: string): string {
  return join(notesDir, `${date}.md`);
}

/** The line every daily note starts with. */
function heading(date: string): string {
  return `# ${date}\n\n`;
}

export type DailyNote = { date: string; text: string };

/** Today's daily note; before the first capture, just its heading. Never creates the file. */
export function readToday(notesDir: string, now = new Date()): DailyNote {
  const date = localDate(now);
  const path = dailyNotePath(notesDir, date);
  return { date, text: existsSync(path) ? readFileSync(path, "utf8") : heading(date) };
}

/**
 * Appends one capture to today's daily note as `- HH:MM text`, creating the note with its heading
 * first if needed. Captures are one line: newlines become spaces. Returns null, saving nothing,
 * when there is no text. Write errors are thrown to the caller.
 */
export function appendCapture(notesDir: string, raw: string, now = new Date()): DailyNote | null {
  const text = raw.replace(/\r?\n/g, " ").trim();
  if (!text) return null;
  const date = localDate(now);
  const path = dailyNotePath(notesDir, date);
  mkdirSync(notesDir, { recursive: true });
  try {
    // "wx" fails if the file exists, so creating the note can never overwrite one.
    writeFileSync(path, heading(date), { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  appendFileSync(path, `- ${localTime(now)} ${text}\n`);
  return readToday(notesDir, now);
}

/** A note containing the searched word: its id (the file name without `.md`) and its matching lines. */
export type SearchHit = { note: string; lines: string[] };

/**
 * Every note on disk containing `query`, newest first. A line matches when it contains the trimmed
 * query, ignoring case. Reads the files on each call (they are the source of truth, so a note edited
 * in a text editor is found by its new text), and only files that exist: a day with no file is not a
 * note. An empty query or a missing notes folder finds nothing. Read errors are thrown to the caller.
 */
export function searchNotes(notesDir: string, query: string): SearchHit[] {
  const word = query.trim().toLowerCase();
  if (!word) return [];
  const hits: SearchHit[] = [];
  for (const note of listNotes(notesDir)) {
    const lines = readFileSync(join(notesDir, `${note}.md`), "utf8")
      .split(/\r?\n/)
      .filter((line) => line.toLowerCase().includes(word))
      .map((line) => line.trimEnd());
    if (lines.length) hits.push({ note, lines });
  }
  return hits.sort((a, b) => (a.note < b.note ? 1 : a.note > b.note ? -1 : 0));
}

/**
 * The id (file name without `.md`) of every note on disk, in no particular order: the one place that
 * says what a note on disk is. A missing notes folder has none. Read errors are thrown to the caller.
 */
export function listNotes(notesDir: string): string[] {
  if (!existsSync(notesDir)) return [];
  return readdirSync(notesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name.slice(0, -".md".length));
}

/** One note: its id (the file name without `.md`) and its text. */
export type Note = { note: string; text: string };

/**
 * The note named `id`, or null when there is no such note or the name would resolve outside the
 * notes folder (`..`, a separator, an absolute path). Never creates anything. Read errors are thrown
 * to the caller.
 */
export function readNote(notesDir: string, id: string): Note | null {
  if (!id || id.includes("\0")) return null;
  const dir = resolve(notesDir);
  const path = resolve(dir, `${id}.md`);
  if (dirname(path) !== dir || !existsSync(path)) return null;
  return { note: id, text: readFileSync(path, "utf8") };
}

/**
 * The date a note was created, as YYYY-MM-DD: for a daily note, the date in its name. Titled notes
 * (Phase 4) will get theirs from SQLite; until then they have none, so they are never old.
 */
export function createdDate(id: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(id);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number) as [number, number, number];
  return localDate(new Date(y, m - 1, d)) === id ? id : null; // 2026-02-30 is not a date
}

const DAY_MS = 86_400_000;
const utcDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};

/**
 * Whether opening note `id` on the local day of `now` opens an old note: one created more than 7
 * days before. The one place the rule lives. Days are counted between UTC midnights, so a daylight
 * saving change in between never shifts the count.
 */
export function isOld(id: string, now = new Date()): boolean {
  const created = createdDate(id);
  if (!created) return false;
  return (utcDay(localDate(now)) - utcDay(created)) / DAY_MS > 7;
}

/** How many old notes the home screen shows each day. */
export const RESURFACE_COUNT = 3;

/**
 * The old notes to show on the local day of `now`: up to RESURFACE_COUNT, picked at random with the
 * local date as the seed, and never the same set as the day before or after once there are 5 or more
 * old notes.
 *
 * Each day ranks the notes that are old that day by a hash of the date and the id, on its own rather
 * than by shuffling the folder listing, so the pick does not depend on file-system order or OS. Even
 * days (counted from 1970-01-01) show their top 3. Odd days show their top 3 unless that equals a
 * neighbouring even day's set; then the third note is swapped for the next-ranked one that makes the
 * set differ from both. So every two days in a row differ, and nothing is stored: the list is the same
 * all day and across restarts, and shifts mid-day only when a note file is added or removed. Read
 * errors are thrown to the caller.
 */
export function resurface(notesDir: string, now = new Date()): string[] {
  const ids = listNotes(notesDir);
  const ranked = (offset: number) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    const date = localDate(day);
    const rank = (id: string) => createHash("sha256").update(`${date}\n${id}`).digest("hex");
    return ids
      .filter((id) => isOld(id, day))
      .map((id) => ({ id, rank: rank(id) }))
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.id < b.id ? -1 : 1))
      .map(({ id }) => id);
  };
  const today = ranked(0);
  const top = today.slice(0, RESURFACE_COUNT);
  if ((utcDay(localDate(now)) / DAY_MS) % 2 === 0) return top;

  const setOf = (picked: string[]) => [...picked].sort().join("\n");
  const neighbours = [ranked(-1), ranked(1)].map((r) => setOf(r.slice(0, RESURFACE_COUNT)));
  for (const last of today.slice(RESURFACE_COUNT - 1)) {
    const pick = [...today.slice(0, RESURFACE_COUNT - 1), last];
    if (!neighbours.includes(setOf(pick))) return pick;
  }
  return top; // too few old notes to differ from both neighbours
}
