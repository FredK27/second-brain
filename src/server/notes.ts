import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The only code that touches the notes folder. Notes are plain markdown and the source of truth:
// this module reads notes, and only creates a note or appends to one, never rewrites or deletes.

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
  if (!word || !existsSync(notesDir)) return [];
  const hits: SearchHit[] = [];
  for (const entry of readdirSync(notesDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const lines = readFileSync(join(notesDir, entry.name), "utf8")
      .split(/\r?\n/)
      .filter((line) => line.toLowerCase().includes(word))
      .map((line) => line.trimEnd());
    if (lines.length) hits.push({ note: entry.name.slice(0, -".md".length), lines });
  }
  return hits.sort((a, b) => (a.note < b.note ? 1 : a.note > b.note ? -1 : 0));
}
