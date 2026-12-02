import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { createApp } from "./app";
import { countEvents, openDb, recordEvent } from "./db";
import { localDate } from "./notes";

let dir: string;
let notesDir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  notesDir = join(dir, "notes");
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

const capture = (app: ReturnType<typeof createApp>, text: unknown) =>
  app.request("/api/captures", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

test("health answers ok", async () => {
  const res = await createApp(db, notesDir).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

test("events are counted by type, with zeros for types not seen", async () => {
  const app = createApp(db, notesDir);
  expect(await (await app.request("/api/events/count")).json()).toEqual({ note_captured: 0 });
  recordEvent(db, "note_captured");
  recordEvent(db, "note_captured");
  expect(await (await app.request("/api/events/count")).json()).toEqual({ note_captured: 2 });
});

test("an app.db from before the note and day columns upgrades in place", () => {
  const path = join(dir, "old.db");
  const old = new Database(path, { create: true });
  old.exec("CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL)");
  old.exec("INSERT INTO events (type, at) VALUES ('note_captured', '2026-01-01T00:00:00.000Z')");
  old.close();
  const upgraded = openDb(path);
  try {
    recordEvent(upgraded, "note_captured", { note: "2026-01-02", day: "2026-01-02" });
    expect(countEvents(upgraded)).toEqual({ note_captured: 2 });
    expect(upgraded.query("SELECT day FROM events WHERE day IS NOT NULL").all()).toEqual([{ day: "2026-01-02" }]);
  } finally {
    upgraded.close();
  }
});

test("a capture is saved to today's note within a second and records one event for today", async () => {
  const app = createApp(db, notesDir);
  const started = performance.now();
  const res = await capture(app, "hello");
  expect(performance.now() - started).toBeLessThan(1000);
  expect(res.status).toBe(201);
  const today = localDate(new Date());
  const note = (await res.json()) as { date: string; text: string };
  expect(note.date).toBe(today);
  expect(note.text).toContain(" hello\n");
  expect(await (await app.request("/api/today")).json()).toEqual(note);
  expect(countEvents(db)).toEqual({ note_captured: 1 });
  expect(db.query("SELECT note, day FROM events").all()).toEqual([{ note: today, day: today }]);
});

test("a blank capture is refused: no file, no event", async () => {
  const app = createApp(db, notesDir);
  for (const text of ["", "   \n "]) {
    const res = await capture(app, text);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBeTruthy();
  }
  expect((await capture(app, 42)).status).toBe(400);
  expect(() => readdirSync(notesDir)).toThrow();
  expect(countEvents(db)).toEqual({ note_captured: 0 });
});

test("a save that fails answers with an error and records no event", async () => {
  writeFileSync(notesDir, "not a folder"); // the notes folder can't be created
  const res = await capture(createApp(db, notesDir), "lost?");
  expect(res.status).toBe(500);
  expect(((await res.json()) as { error: string }).error).toStartWith("Could not save");
  expect(countEvents(db)).toEqual({ note_captured: 0 });
});

test("after a restart, today's note and its file still hold every capture", async () => {
  await capture(createApp(db, notesDir), "first");
  await capture(createApp(db, notesDir), "second");
  db.close();
  db = openDb(join(dir, "app.db"));

  const { text } = (await (await createApp(db, notesDir).request("/api/today")).json()) as { text: string };
  expect(text).toMatch(/- \d\d:\d\d first\n- \d\d:\d\d second\n$/);
  expect(readFileSync(join(notesDir, `${localDate(new Date())}.md`), "utf8")).toBe(text);
  expect(countEvents(db)).toEqual({ note_captured: 2 });
});

test("a capture still succeeds when recording its event fails", async () => {
  db.exec("DROP TABLE events");
  const res = await capture(createApp(db, notesDir), "kept");
  expect(res.status).toBe(201);
  expect(readFileSync(join(notesDir, `${localDate(new Date())}.md`), "utf8")).toContain(" kept\n");
});

test("stats prints the same format with no database at all", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.stdout.toString().trim()).toBe("note_captured 0");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});
