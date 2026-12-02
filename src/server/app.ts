import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, recordEvent } from "./db";
import { appendCapture, readToday } from "./notes";

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database, notesDir: string): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));

  app.get("/api/today", (c) => c.json(readToday(notesDir)));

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
