import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countEvents, eventDays, openDb, recordEvent } from "./db";

test("countEvents with a day counts only that day's events, with zeros for types not seen", () => {
  const db = openDb(":memory:");
  try {
    recordEvent(db, "note_captured", { day: "2026-11-12" });
    recordEvent(db, "note_captured", { day: "2026-11-12" });
    recordEvent(db, "note_captured", { day: "2026-11-11" });
    recordEvent(db, "note_captured");
    expect(countEvents(db, { day: "2026-11-12" })).toEqual({ note_captured: 2, old_note_opened: 0 });
    expect(countEvents(db, { day: "2026-11-10" })).toEqual({ note_captured: 0, old_note_opened: 0 });
    expect(countEvents(db)).toEqual({ note_captured: 4, old_note_opened: 0 });
  } finally {
    db.close();
  }
});

test("an old note opened is recorded once per note per day; captures are never merged", () => {
  const db = openDb(":memory:");
  try {
    expect(recordEvent(db, "old_note_opened", { note: "2026-11-01", day: "2026-11-12" })).toBe(true);
    expect(recordEvent(db, "old_note_opened", { note: "2026-11-01", day: "2026-11-12" })).toBe(false);
    expect(recordEvent(db, "old_note_opened", { note: "2026-11-01", day: "2026-11-13" })).toBe(true);
    expect(recordEvent(db, "old_note_opened", { note: "2026-11-02", day: "2026-11-12" })).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect(recordEvent(db, "note_captured", { note: "2026-11-12", day: "2026-11-12" })).toBe(true);
    }
    expect(countEvents(db, { day: "2026-11-12" })).toEqual({ note_captured: 3, old_note_opened: 2 });
    expect(countEvents(db)).toEqual({ note_captured: 3, old_note_opened: 3 });
  } finally {
    db.close();
  }
});

test("an app.db from before the once-per-day rule gets it on open and keeps its rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "db-test-"));
  const path = join(dir, "app.db");
  try {
    const old = new Database(path, { create: true });
    old.exec("CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL, note TEXT, day TEXT)");
    old.exec("INSERT INTO events (type, at, note, day) VALUES ('note_captured', '2026-11-12T09:00:00.000Z', '2026-11-12', '2026-11-12')");
    old.close();
    const db = openDb(path);
    try {
      recordEvent(db, "old_note_opened", { note: "2026-11-01", day: "2026-11-12" });
      expect(recordEvent(db, "old_note_opened", { note: "2026-11-01", day: "2026-11-12" })).toBe(false);
      expect(countEvents(db)).toEqual({ note_captured: 1, old_note_opened: 1 });
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("eventDays lists each day with an event of the type once, leaving out other types and events with no day", () => {
  const db = openDb(":memory:");
  try {
    recordEvent(db, "note_captured", { day: "2026-11-12" });
    recordEvent(db, "note_captured", { day: "2026-11-12" });
    recordEvent(db, "note_captured", { day: "2026-11-10" });
    recordEvent(db, "note_captured");
    recordEvent(db, "old_note_opened", { note: "2026-10-01", day: "2026-11-11" });
    expect(eventDays(db, "note_captured")).toEqual(new Set(["2026-11-12", "2026-11-10"]));
  } finally {
    db.close();
  }
});
