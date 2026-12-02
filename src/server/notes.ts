import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The only code that touches the notes folder. Notes are plain markdown and the source of truth:
// this module only creates a note or appends to one, never rewrites or deletes.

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

export type DailyNote = { date: string; text: string };

/** Today's daily note, or empty text when nothing has been captured today. Never creates the file. */
export function readToday(notesDir: string, now = new Date()): DailyNote {
  const date = localDate(now);
  const path = dailyNotePath(notesDir, date);
  return { date, text: existsSync(path) ? readFileSync(path, "utf8") : "" };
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
    writeFileSync(path, `# ${date}\n\n`, { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  appendFileSync(path, `- ${localTime(now)} ${text}\n`);
  return readToday(notesDir, now);
}
