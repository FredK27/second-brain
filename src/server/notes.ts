import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { linkTitles } from "../links";
import { lineContains, searchWord } from "../match";

// The only code that touches the notes folder. Notes are plain markdown and the source of truth:
// this module reads notes, and only creates a note or appends to one, never rewrites or deletes.
// A note name from the browser is never used as a path directly: readNote only reads a note whose
// name it found in the notes folder's listing, so nothing outside the folder can be named.

/**
 * A failure whose message names only a note, never a path or a file-system error, so the API may
 * show it as it is. Any other error thrown from here may carry a path on disk and is only logged.
 */
export class NoteError extends Error {}

/** A NoteError saying the note named does not exist: the caller's mistake, not a failure. */
export class MissingNoteError extends NoteError {}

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

/**
 * Today's daily note; before the first capture, just its heading. Never creates the file. When the
 * file exists but can't be read, it is logged and named in `unreadable`, with no text, so the home
 * screen still loads and says so; the file is left as it is.
 */
export function readToday(notesDir: string, now = new Date()): Note & { unreadable: string[] } {
  const date = localDate(now);
  if (!existsSync(dailyNotePath(notesDir, date))) return { note: date, text: heading(date), unreadable: [] };
  const text = readNoteFile(notesDir, date);
  return text === null ? { note: date, text: "", unreadable: [date] } : { note: date, text, unreadable: [] };
}

/**
 * Appends one capture to the note `into` names, or, without `into`, to today's daily note, creating
 * that with its heading first if needed. A note `into` names must already exist (found in the folder
 * listing, in any letter case): a capture never creates one, so an error is thrown when there is
 * none (a MissingNoteError). The line is `- HH:MM text` in today's daily note and `- YYYY-MM-DD HH:MM
 * text` in any other note, so the day a thought was captured is never lost. A note whose text doesn't end with a
 * newline (after a hand edit, say) gets one before the line, so the capture never joins its last
 * line; the existing text is never changed. Captures are one line: newlines become spaces.
 * Returns the note written to, or null, saving nothing, when there is no text. A note file that
 * can't be read fails the capture before anything is written, with a NoteError naming only the note
 * (the log has the file and error). Write errors are thrown to the caller as they are.
 */
export function appendCapture(notesDir: string, raw: string, now = new Date(), into?: string): Note | null {
  const text = raw.replace(/\r?\n/g, " ").trim();
  if (!text) return null;
  const today = localDate(now);
  let note = today;
  if (into === undefined) {
    mkdirSync(notesDir, { recursive: true });
    try {
      // "wx" fails if the file exists, so creating the note can never overwrite one.
      writeFileSync(dailyNotePath(notesDir, today), heading(today), { flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  } else {
    const found = findNote(notesDir, into);
    if (found === null) throw new MissingNoteError(`No note named “${into}”`);
    note = found;
  }
  const stamp = note === today ? localTime(now) : `${today} ${localTime(now)}`;
  const path = join(notesDir, `${note}.md`);
  const before = readNoteFile(notesDir, note);
  if (before === null) throw new NoteError(`“${note}” could not be read`);
  const added = `${before === "" || before.endsWith("\n") ? "" : "\n"}- ${stamp} ${text}\n`;
  appendFileSync(path, added);
  return { note, text: before + added };
}

/** A note containing the searched word: its id (the file name without `.md`) and its matching lines. */
export type SearchHit = { note: string; lines: string[] };

/** One note: its id (the file name without `.md`) and its text. */
export type Note = { note: string; text: string };

/**
 * Every note on disk, read now: the files are the source of truth, so a note edited in a text editor
 * is read with its new text, and only files that exist are notes (a day with no file is not one). A
 * missing notes folder has no notes. A note file that can't be read is skipped, logged with its name
 * and error, and named in `unreadable` (by id, Z to A), so one bad file never hides the others. A
 * folder that can't be listed is an error thrown to the caller.
 */
function readNotes(notesDir: string): { notes: Note[]; unreadable: string[] } {
  const notes: Note[] = [];
  const unreadable: string[] = [];
  for (const note of listNotes(notesDir)) {
    const text = readNoteFile(notesDir, note);
    if (text === null) unreadable.push(note);
    else notes.push({ note, text });
  }
  return { notes, unreadable: unreadable.sort(newestFirst) };
}

/**
 * The text of the note file `id` names, or null when it can't be read. The failure is logged with the
 * file name and error: the one place an unreadable note file is skipped and logged.
 */
function readNoteFile(notesDir: string, id: string): string | null {
  try {
    return readFileSync(join(notesDir, `${id}.md`), "utf8");
  } catch (err) {
    console.error(`skipped note "${id}.md": could not read it:`, err);
    return null;
  }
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

/**
 * Whether two ids name the same note. They do when they differ only in letter case: macOS and
 * Windows treat `Bob Smith.md` and `bob smith.md` as one file, so the app does too, on every system.
 */
const sameNote = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The id, as spelled on disk, of the note `id` names, or null when there is none. */
function findNote(notesDir: string, id: string): string | null {
  return listNotes(notesDir).find((note) => sameNote(note, id)) ?? null;
}

/** Newest first: sort keys (and the ids of unreadable notes) compared as text, Z to A. */
const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/**
 * Where `note` sits in newest-first order: `<created date>/<id>`, the one place that order is decided,
 * and also the search paging cursor. Compared as text with newestFirst, keys put notes by created date
 * (createdDate), newest first, then notes of the same date by id, Z to A. A titled note with no created
 * date has an empty date, so its key starts with `/`, which sorts below any digit: after every dated
 * note. A file name can't hold `/` and the date is fixed-length or empty, so keys are unique and
 * compare date first.
 */
function sortKey(note: Note): string {
  return `${createdDate(note) ?? ""}/${note.note}`;
}

/** How many hits one page of search answers. The one place the page size lives. */
export const SEARCH_PAGE_SIZE = 20;

/**
 * One page of a search: up to SEARCH_PAGE_SIZE hits, how many notes match in all, whether more follow,
 * the cursor that asks for the next page (`next`, null on the last page), and the notes that could
 * not be read (see readNotes).
 */
export type SearchPage = { total: number; hits: SearchHit[]; more: boolean; next: string | null; unreadable: string[] };

/**
 * One page of the notes containing `query`, newest first by created date (see sortKey), how many
 * notes contain it in all, and the notes that could not be read. A line matches when it contains the
 * trimmed query, ignoring case. Without `before` the page is the newest; `before` is the `next` of the
 * page already shown, a position in that order that doesn't depend on any note still existing, and
 * the page is the hits after it, so a note captured between pages never shifts or repeats one.
 * `before` is only compared with sort keys, never used as a path. An empty query finds nothing and
 * reads nothing. Unreadable notes are skipped and named in `unreadable` on every page; a folder that
 * can't be listed is thrown to the caller.
 */
export function searchNotes(notesDir: string, query: string, before?: string): SearchPage {
  const word = searchWord(query);
  if (!word) return { total: 0, hits: [], more: false, next: null, unreadable: [] };
  const { notes, unreadable } = readNotes(notesDir);
  const all: { key: string; hit: SearchHit }[] = [];
  for (const note of notes) {
    const lines = note.text
      .split(/\r?\n/)
      .filter((line) => lineContains(line, word))
      .map((line) => line.trimEnd());
    if (lines.length) all.push({ key: sortKey(note), hit: { note: note.note, lines } });
  }
  all.sort((a, b) => newestFirst(a.key, b.key));
  const rest = before === undefined ? all : all.filter(({ key }) => newestFirst(key, before) > 0);
  const page = rest.slice(0, SEARCH_PAGE_SIZE);
  const more = rest.length > SEARCH_PAGE_SIZE;
  return { total: all.length, hits: page.map(({ hit }) => hit), more, next: more ? page.at(-1)!.key : null, unreadable };
}

/**
 * The ids of every other note that links to note `id` with `[[...]]`, newest first by created date
 * (see sortKey): a note linking to itself is not its own backlink. A link names a note by its title,
 * ignoring case, so `[[a/B]]` links to the note `a-b`. Notes that can't be read are skipped and named
 * in `unreadable`; a folder that can't be listed is thrown to the caller.
 */
export function backlinks(notesDir: string, id: string): { backlinks: string[]; unreadable: string[] } {
  const { notes, unreadable } = readNotes(notesDir);
  const named = (title: string) => sameNote(noteIdForTitle(title) ?? "", id);
  const linking = notes.filter((note) => !sameNote(note.note, id) && linkTitles(note.text).some(named));
  const keyed = linking.map((note) => ({ key: sortKey(note), note: note.note }));
  return { backlinks: keyed.sort((a, b) => newestFirst(a.key, b.key)).map((n) => n.note), unreadable };
}

/**
 * The note `id` names, under its id as spelled on disk, or null when the notes folder holds no such
 * note (a name outside the folder never matches its listing). Never creates anything. Read errors
 * are thrown to the caller.
 */
export function readNote(notesDir: string, id: string): Note | null {
  const note = findNote(notesDir, id);
  return note === null ? null : { note, text: readFileSync(join(notesDir, `${note}.md`), "utf8") };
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
 * The line under a titled note's heading that records the local date the app created it, so the note
 * can count as old: `Created YYYY-MM-DD`. Written by ensureTitledNote, read by createdDate.
 */
const CREATED = "Created ";

/**
 * Makes sure the note `[[title]]` links to exists, and returns its id as spelled on disk: an existing
 * note it names (in any letter case, a daily note too) is found, and left as it is. Otherwise it is
 * created with its `# Title` heading, a blank line and `Created <local date of now>`. Never overwrites.
 * Null when the title is blank. Write errors are thrown to the caller.
 */
export function ensureTitledNote(notesDir: string, title: string, now = new Date()): string | null {
  const id = noteIdForTitle(title);
  if (!id) return null;
  const existing = findNote(notesDir, id);
  if (existing !== null) return existing;
  mkdirSync(notesDir, { recursive: true });
  try {
    // The id holds no separator, so the file is inside the notes folder; "wx" never overwrites.
    writeFileSync(join(notesDir, `${id}.md`), `# ${title.trim()}\n\n${CREATED}${localDate(now)}\n\n`, { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  return id;
}

/** `date` when it is a real YYYY-MM-DD date (2026-02-30 is not), else null. */
function validDate(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number) as [number, number, number];
  return localDate(new Date(y, m - 1, d)) === date ? date : null;
}

/**
 * The date a note was created, as YYYY-MM-DD. For a daily note, the date in its name, whatever its
 * text says. For any other note, the date on the `Created YYYY-MM-DD` line the app writes as its
 * third line, under the heading and a blank line; the same words further down the note don't count.
 * A note with neither has no created date, so it is never old: titled notes made before the app
 * recorded the date, or by hand, until the owner adds the line.
 */
export function createdDate({ note, text }: Note): string | null {
  const daily = validDate(note);
  if (daily) return daily;
  const recorded = new RegExp(`^#[^\\r\\n]*\\r?\\n\\r?\\n${CREATED}(\\S+)\\r?(?:\\n|$)`).exec(text);
  return recorded ? validDate(recorded[1]!) : null;
}

const DAY_MS = 86_400_000;
const utcDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};

/**
 * Whether opening `note` on the local day of `now` opens an old note: one created (createdDate) more
 * than 7 days before. The one place the rule lives. Days are counted between UTC midnights, so a
 * daylight saving change in between never shifts the count.
 */
export function isOld(note: Note, now = new Date()): boolean {
  const created = createdDate(note);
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
 * all day and across restarts, and shifts mid-day only when a note file is added or removed. A note
 * file that can't be read is skipped, logged and named in `unreadable` (see readNotes); a folder that
 * can't be listed is thrown to the caller.
 */
export function resurface(notesDir: string, now = new Date()): { notes: string[]; unreadable: string[] } {
  const { notes: read, unreadable } = readNotes(notesDir);
  const ranked = (offset: number) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    const date = localDate(day);
    const rank = (id: string) => createHash("sha256").update(`${date}\n${id}`).digest("hex");
    return read
      .filter((n) => isOld(n, day))
      .map(({ note: id }) => ({ id, rank: rank(id) }))
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.id < b.id ? -1 : 1))
      .map(({ id }) => id);
  };
  const today = ranked(0);
  const top = today.slice(0, RESURFACE_COUNT);
  if ((utcDay(localDate(now)) / DAY_MS) % 2 === 0) return { notes: top, unreadable };

  const setOf = (picked: string[]) => [...picked].sort().join("\n");
  const neighbours = [ranked(-1), ranked(1)].map((r) => setOf(r.slice(0, RESURFACE_COUNT)));
  for (const last of today.slice(RESURFACE_COUNT - 1)) {
    const pick = [...today.slice(0, RESURFACE_COUNT - 1), last];
    if (!neighbours.includes(setOf(pick))) return { notes: pick, unreadable };
  }
  return { notes: top, unreadable }; // too few old notes to differ from both neighbours
}
