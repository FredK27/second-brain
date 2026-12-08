import { expect, test } from "bun:test";
import { openDb, recordEvent } from "./db";
import { captureHabit } from "./habit";

/** The habit of a fresh database holding one capture on each of `days` (repeats allowed), as of `now`. */
function habit(days: string[], now: Date, opened: string[] = []) {
  const db = openDb(":memory:");
  try {
    for (const day of days) recordEvent(db, "note_captured", { note: day, day });
    for (const day of opened) recordEvent(db, "old_note_opened", { note: "2026-01-01", day });
    return captureHabit(db, now);
  } finally {
    db.close();
  }
}

/** Runs `body` with the local time zone set to `zone`, then restores the zone in effect before. */
function inZone<T>(zone: string, body: () => T): T {
  const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = zone;
  try {
    return body();
  } finally {
    process.env.TZ = before;
  }
}

const noon = new Date(2026, 11, 8, 12); // local 2026-12-08

test("with no captures ever, today is 0 and the streak is 0", () => {
  expect(habit([], noon)).toEqual({ today: 0, streak: 0 });
});

test("today counts every capture on the local date", () => {
  expect(habit(["2026-12-08", "2026-12-08", "2026-12-08", "2026-12-07"], noon)).toEqual({ today: 3, streak: 2 });
});

test("today counts once it has a capture; before that, the streak counts up to yesterday", () => {
  expect(habit(["2026-12-07", "2026-12-08"], noon).streak).toBe(2);
  expect(habit(["2026-12-07"], noon)).toEqual({ today: 0, streak: 1 });
  expect(habit(["2026-12-06"], noon).streak).toBe(0);
});

test("a day with no captures ends the streak", () => {
  const days = ["2026-12-08", "2026-12-07", "2026-12-05", "2026-12-04", "2026-12-03"];
  expect(habit(days, noon).streak).toBe(2);
});

test("opening old notes is not capturing", () => {
  expect(habit([], noon, ["2026-12-07", "2026-12-08"])).toEqual({ today: 0, streak: 0 });
});

test("the streak runs across a DST change without skipping or repeating a day", () => {
  // New York springs forward on 2026-03-08, a 23-hour day: 24 hours before 00:30 on the 9th is the 7th.
  inZone("America/New_York", () => {
    expect(habit(["2026-03-07", "2026-03-08", "2026-03-09"], new Date(2026, 2, 9, 0, 30)).streak).toBe(3);
  });
});

test("today is the local date, not UTC's", () => {
  const at = new Date("2026-12-08T03:30:00Z"); // 22:30 on 2026-12-07 in New York
  inZone("America/New_York", () => {
    expect(habit(["2026-12-07"], at)).toEqual({ today: 1, streak: 1 });
    expect(habit(["2026-12-08"], at)).toEqual({ today: 0, streak: 0 });
    expect(habit(["2026-12-06"], at)).toEqual({ today: 0, streak: 1 });
  });
  inZone("UTC", () => {
    expect(habit(["2026-12-08"], at)).toEqual({ today: 1, streak: 1 });
  });
});
