import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings. `old_note_opened` is written when an old
// note is opened, at most once per note per day: the index below enforces that.
export const EVENT_TYPES = ["note_captured", "old_note_opened"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// The event counted at most once per note per day (a unique index in openDb).
const ONCE_PER_NOTE_PER_DAY = "old_note_opened" satisfies EventType;

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  );`);
  // Columns added after the first release. Added in place so an older app.db keeps its rows.
  const columns = (db.query("PRAGMA table_info(events)").all() as { name: string }[]).map((c) => c.name);
  for (const column of ["note", "day"]) {
    if (!columns.includes(column)) db.exec(`ALTER TABLE events ADD COLUMN ${column} TEXT`);
  }
  // Added after the first release; no such event existed before it, so it builds on any older app.db.
  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS events_once_per_note_per_day ON events(note, day) WHERE type = '${ONCE_PER_NOTE_PER_DAY}'`,
  );
  return db;
}

/**
 * Records one event and returns whether it was stored: an event already recorded for its note and
 * day, where that is the rule, is ignored. Other events are always stored.
 * `note` is the note's id and `day` the local date (YYYY-MM-DD) it happened on.
 */
export function recordEvent(
  db: Database,
  type: EventType,
  { note, day, at = new Date() }: { note?: string; day?: string; at?: Date } = {},
): boolean {
  return (
    db
      .query("INSERT OR IGNORE INTO events (type, at, note, day) VALUES (?, ?, ?, ?)")
      .run(type, at.toISOString(), note ?? null, day ?? null).changes > 0
  );
}

/**
 * How many events of each type were recorded, or only those recorded for `day`, the local date
 * (YYYY-MM-DD) the event happened on. Types with none still appear, with 0.
 */
export function countEvents(db: Database, { day }: { day?: string } = {}): Record<EventType, number> {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const rows = (
    day === undefined
      ? db.query("SELECT type, COUNT(*) AS n FROM events GROUP BY type").all()
      : db.query("SELECT type, COUNT(*) AS n FROM events WHERE day = ? GROUP BY type").all(day)
  ) as { type: string; n: number }[];
  for (const row of rows) {
    if ((EVENT_TYPES as readonly string[]).includes(row.type)) counts[row.type as EventType] = row.n;
  }
  return counts;
}

/** The local dates (YYYY-MM-DD) with at least one event of `type`. Events recorded without a day are left out. */
export function eventDays(db: Database, type: EventType): Set<string> {
  const rows = db.query("SELECT DISTINCT day FROM events WHERE type = ? AND day IS NOT NULL").all(type) as { day: string }[];
  return new Set(rows.map((r) => r.day));
}
