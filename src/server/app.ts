import { type Context, Hono } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, recordEvent } from "./db";
import { captureHabit } from "./habit";
import { appendCapture, MissingNoteError, NoteError, backlinks, ensureTitledNote, isOld, localDate, type Note, readNote, readToday, resurface, searchNotes } from "./notes";

// Answers a request that failed with 500 and logs the error, path and all; or, when the error says
// the note named does not exist (a MissingNoteError), with 404 and no log: that is the caller's
// mistake, not a failure. The answer says `what` failed and why: the error's own words when it is a
// NoteError (they name only a note), else `reason`. Never a file-system message, which can hold a
// path on disk.
function failed(c: Context, log: string, what: string, reason: string, err: unknown) {
  const error = `${what}: ${err instanceof NoteError ? err.message : reason}`;
  if (err instanceof MissingNoteError) return c.json({ error }, 404);
  console.error(`${log} failed:`, err);
  return c.json({ error }, 500);
}

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database, notesDir: string): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));

  // Today's daily note, with `unreadable` naming it when its file can't be read.
  app.get("/api/today", (c) => c.json(readToday(notesDir)));

  // Today's capture count and the capture streak for the home screen, as { today, streak }: the same
  // `note_captured` events, counted the same way, as `bun run stats`.
  app.get("/api/habit", (c) => {
    try {
      return c.json(captureHabit(db));
    } catch (err) {
      return failed(c, "habit", "Could not count captures", "the app's data could not be read.", err);
    }
  });

  // One page of the notes containing the word in `q`, newest first, with their matching lines, as
  // { total, hits, more, next, unreadable }; `before` (the previous page's `next`) asks for the next page,
  // and `unreadable` names the notes skipped because they could not be read. No match, or no `q`, has
  // no hits. A folder that can't be listed is a 500.
  app.get("/api/search", (c) => {
    try {
      return c.json(searchNotes(notesDir, c.req.query("q") ?? "", c.req.query("before") || undefined));
    } catch (err) {
      return failed(c, "search", "Could not search", "the notes could not be read.", err);
    }
  });

  // The day's old notes for the home screen, as { notes, unreadable }; `unreadable` names the notes
  // skipped because they could not be read. Seeing a note is not opening it, so this records nothing.
  app.get("/api/resurfaced", (c) => {
    try {
      return c.json(resurface(notesDir));
    } catch (err) {
      return failed(c, "resurfacing", "Could not load old notes", "the notes could not be read.", err);
    }
  });

  // One note, by id, with the ids of the notes that link to it and of the notes that could not be read
  // to find them (`unreadable`). Every way of opening a note (search, resurfacing, links) goes through
  // here, so opening an old note always counts toward the bet.
  app.get("/api/notes/:id", (c) => {
    const id = c.req.param("id");
    let note: (Note & { backlinks: string[] }) | null;
    try {
      const read = readNote(notesDir, id);
      note = read && { ...read, ...backlinks(notesDir, read.note) };
    } catch (err) {
      return failed(c, "open", `Could not open “${id}”`, "it could not be read.", err);
    }
    if (!note) return c.json({ error: `No note named “${id}”` }, 404);

    // The note is read. A failed event is logged, not reported, so the owner still sees the note.
    const now = new Date();
    if (isOld(note, now)) {
      try {
        recordEvent(db, "old_note_opened", { note: note.note, day: localDate(now) });
      } catch (err) {
        console.error("recording old_note_opened failed:", err);
      }
    }
    return c.json(note);
  });

  // Following a `[[title]]` link: makes sure the note exists (created with its heading when missing,
  // never overwritten) and answers its id as spelled on disk. The UI then opens it through GET /api/notes/:id, so every
  // open is still counted in one place.
  app.post("/api/notes", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { title?: unknown } | null;
    if (typeof body?.title !== "string") return c.json({ error: "Expected { title: string }" }, 400);

    let note;
    try {
      note = ensureTitledNote(notesDir, body.title);
    } catch (err) {
      return failed(c, "create", `Could not create “${body.title}”`, "the notes could not be read or written.", err);
    }
    if (!note) return c.json({ error: `Not a note title: “${body.title}”` }, 400);
    return c.json({ note });
  });

  // Appends one thought to the note named `note`, or to today's daily note when there is none, and
  // answers with that note as saved, its backlinks and its unreadable notes, as GET /api/notes/:id
  // does, so the panel shows them as they are on disk; when the folder can't be listed, the answer has
  // neither. The note must exist: a capture never creates a titled note; when it doesn't, the answer is 404.
  app.post("/api/captures", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { text?: unknown; note?: unknown } | null;
    if (typeof body?.text !== "string" || (body.note !== undefined && typeof body.note !== "string")) {
      return c.json({ error: "Expected { text: string, note?: string }" }, 400);
    }

    const now = new Date();
    let note;
    try {
      note = appendCapture(notesDir, body.text, now, body.note);
    } catch (err) {
      return failed(c, "capture", "Could not save", "the note could not be written.", err);
    }
    if (!note) return c.json({ error: "Nothing to save" }, 400);

    // The thought is saved. A failed event or backlinks read is logged, not reported, so a retry
    // never duplicates it.
    try {
      recordEvent(db, "note_captured", { note: note.note, day: localDate(now) });
    } catch (err) {
      console.error("recording note_captured failed:", err);
    }
    let links;
    try {
      links = backlinks(notesDir, note.note);
    } catch (err) {
      console.error("reading backlinks after a capture failed:", err);
    }
    return c.json({ ...note, ...links }, 201); // no `backlinks` or `unreadable` when unread
  });

  return app;
}
