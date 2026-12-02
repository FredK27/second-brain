import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { linkTitles } from "../links";

// The only code that touches the notes folder. Notes are plain markdown and the source of truth:
// this module reads notes, and only creates a note or appends to one, never rewrites or deletes.
// A note name from the browser is never used as a path directly: notePath refuses any name that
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

/** One note: its id (the file name without `.md`) and its text. */
export type Note = { note: string; text: string };

/**
 * Every note on disk, read now: the files are the source of truth, so a note edited in a text editor
 * is read with its new text, and only files that exist are notes (a day with no file is not one). A
 * missing notes folder has no notes. Read errors are thrown to the caller.
 */
function* eachNote(notesDir: string): Generator<Note> {
  if (!existsSync(notesDir)) return;
  for (const entry of readdirSync(notesDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    yield { note: entry.name.slice(0, -".md".length), text: readFileSync(join(notesDir, entry.name), "utf8") };
  }
}

/** Newest first: ids compare as text, so dated notes sort by date. */
const byNewest = (a: { note: string }, b: { note: string }) => (a.note < b.note ? 1 : a.note > b.note ? -1 : 0);

/**
 * Every note containing `query`, newest first. A line matches when it contains the trimmed query,
 * ignoring case. An empty query finds nothing. Read errors are thrown to the caller.
 */
export function searchNotes(notesDir: string, query: string): SearchHit[] {
  const word = query.trim().toLowerCase();
  if (!word) return [];
  const hits: SearchHit[] = [];
  for (const { note, text } of eachNote(notesDir)) {
    const lines = text
      .split(/\r?\n/)
      .filter((line) => line.toLowerCase().includes(word))
      .map((line) => line.trimEnd());
    if (lines.length) hits.push({ note, lines });
  }
  return hits.sort(byNewest);
}

/**
 * The ids of every note that links to note `id` with `[[...]]`, newest first. A link names a note
 * by its title, so `[[a/b]]` links to the note `a-b`. Read errors are thrown to the caller.
 */
export function backlinks(notesDir: string, id: string): string[] {
  const linking: Note[] = [];
  for (const note of eachNote(notesDir)) {
    if (linkTitles(note.text).some((title) => noteIdForTitle(title) === id)) linking.push(note);
  }
  return linking.sort(byNewest).map((n) => n.note);
}

/**
 * The file for note `id`, or null when the name would resolve outside the notes folder (`..`, a
 * separator, an absolute path). The one guard between a name from the browser and a path.
 */
function notePath(notesDir: string, id: string): string | null {
  if (!id || id.includes("\0")) return null;
  const dir = resolve(notesDir);
  const path = resolve(dir, `${id}.md`);
  return dirname(path) === dir ? path : null;
}

/**
 * The note named `id`, or null when there is no such note or the name is outside the notes folder.
 * Never creates anything. Read errors are thrown to the caller.
 */
export function readNote(notesDir: string, id: string): Note | null {
  const path = notePath(notesDir, id);
  if (!path || !existsSync(path)) return null;
  return { note: id, text: readFileSync(path, "utf8") };
}

/**
 * The id of the titled note `[[title]]` names: the trimmed title, with every character that is
 * invalid in a file name on Windows, macOS or Linux replaced by `-`, so it never holds a separator.
 * Null when the title is blank. The one place the titled-note file-name rule lives.
 */
export function noteIdForTitle(title: string): string | null {
  return title.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-") || null;
}

/**
 * Makes sure the note `[[title]]` links to exists: creates it with its `# Title` heading when it is
 * missing, and never overwrites one that exists (a daily note named by its date is simply found).
 * Returns its id and whether it was created, or null when the title names no note. Write errors are
 * thrown to the caller.
 */
export function ensureTitledNote(notesDir: string, title: string): { note: string; created: boolean } | null {
  const id = noteIdForTitle(title);
  const path = id && notePath(notesDir, id);
  if (!id || !path) return null;
  mkdirSync(notesDir, { recursive: true });
  try {
    writeFileSync(path, `# ${title.trim()}\n\n`, { flag: "wx" }); // "wx": never overwrites
    return { note: id, created: true };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    return { note: id, created: false };
  }
}

/**
 * The date a note was created, as YYYY-MM-DD: for a daily note, the date in its name. Titled notes
 * have none recorded yet, so they are never old.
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
