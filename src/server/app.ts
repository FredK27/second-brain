import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, recordEvent } from "./db";
import { appendCapture, isOld, localDate, readNote, readToday, resurface, searchNotes } from "./notes";

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database, notesDir: string): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));

  app.get("/api/today", (c) => c.json(readToday(notesDir)));

  // Every note containing the word in `q`, with its matching lines. No match, or no `q`, is [].
  app.get("/api/search", (c) => {
    try {
      return c.json(searchNotes(notesDir, c.req.query("q") ?? ""));
    } catch (err) {
      console.error("search failed:", err);
      return c.json({ error: `Could not search: ${(err as Error).message}` }, 500);
    }
  });

  // The day's old notes for the home screen. Seeing a note is not opening it, so this records nothing.
  app.get("/api/resurfaced", (c) => {
    try {
      return c.json(resurface(notesDir));
    } catch (err) {
      console.error("resurfacing failed:", err);
      return c.json({ error: `Could not load old notes: ${(err as Error).message}` }, 500);
    }
  });

  // One note, by id. Every way of opening a note (search now, resurfacing and links later) goes
  // through here, so opening an old note always counts toward the bet.
  app.get("/api/notes/:id", (c) => {
    const id = c.req.param("id");
    let note;
    try {
      note = readNote(notesDir, id);
    } catch (err) {
      console.error("open failed:", err);
      return c.json({ error: `Could not open: ${(err as Error).message}` }, 500);
    }
    if (!note) return c.json({ error: `No note named “${id}”` }, 404);

    // The note is read. A failed event is logged, not reported, so the owner still sees the note.
    const now = new Date();
    if (isOld(note.note, now)) {
      try {
        recordEvent(db, "old_note_opened", { note: note.note, day: localDate(now) });
      } catch (err) {
        console.error("recording old_note_opened failed:", err);
      }
    }
    return c.json(note);
  });

  // Appends one thought to today's note and answers with the note as saved.
  app.post("/api/captures", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { text?: unknown } | null;
    if (typeof body?.text !== "string") return c.json({ error: "Expected { text: string }" }, 400);

    let note;
    try {
      note = appendCapture(notesDir, body.text);
    } catch (err) {
      console.error("capture failed:", err);
      return c.json({ error: `Could not save: ${(err as Error).message}` }, 500);
    }
    if (!note) return c.json({ error: "Nothing to save" }, 400);

    // The thought is saved. A failed event is logged, not reported, so a retry never duplicates it.
    try {
      recordEvent(db, "note_captured", { note: note.date, day: note.date });
    } catch (err) {
      console.error("recording note_captured failed:", err);
    }
    return c.json(note, 201);
  });

  return app;
}
