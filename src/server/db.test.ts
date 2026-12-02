import { expect, test } from "bun:test";
import { countEvents, openDb, recordEvent } from "./db";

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
