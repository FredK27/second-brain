import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings. `old_note_opened` is written from Phase 2;
// stats already reads it.
export const EVENT_TYPES = ["note_captured", "old_note_opened"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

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
  return db;
}

/** Records one event. `note` is the note's id and `day` the local date (YYYY-MM-DD) it happened on. */
export function recordEvent(
  db: Database,
  type: EventType,
  { note, day, at = new Date() }: { note?: string; day?: string; at?: Date } = {},
): void {
  db.query("INSERT INTO events (type, at, note, day) VALUES (?, ?, ?, ?)").run(
    type,
    at.toISOString(),
    note ?? null,
    day ?? null,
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
