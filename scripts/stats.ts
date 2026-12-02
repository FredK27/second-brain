// `bun run stats`: the bet's numbers. One row per local day for the last 14 days, oldest first,
// then the two summary lines from PRD.md. It prints the same format whether or not any data exists
// yet (zeros on a fresh clone), and names events through EventType rather than free strings.
import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type EventType, countEvents, openDb } from "../src/server/db";
import { localDate } from "../src/server/notes";

const DAYS = 14;

// Which event each column counts. Checked against EVENT_TYPES, so renaming an event breaks the compile.
const COLUMNS = { captured: "note_captured", old_opened: "old_note_opened" } as const satisfies Record<
  string,
  EventType
>;

/** The `n` local dates ending with `today`, oldest first. Calendar arithmetic, so DST changes don't skip or repeat a day. */
export function lastDays(today: Date, n = DAYS): string[] {
  return Array.from({ length: n }, (_, i) =>
    localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1 - i))),
  );
}

/** The full `bun run stats` output for the 14 local days ending with `today`. */
export function statsReport(db: Database, today = new Date()): string {
  const rows = lastDays(today).map((day) => {
    const counts = countEvents(db, { day });
    return { day, captured: counts[COLUMNS.captured], old_opened: counts[COLUMNS.old_opened] };
  });
  const total = (column: keyof typeof COLUMNS) => rows.reduce((sum, r) => sum + r[column], 0);
  const daysWithAny = (column: keyof typeof COLUMNS) => rows.filter((r) => r[column] > 0).length;
  return [
    "date        captured  old_opened",
    ...rows.map((r) => `${r.day.padEnd(12)}${String(r.captured).padEnd(10)}${r.old_opened}`),
    `captured total=${total("captured")} avg_per_day=${(total("captured") / DAYS).toFixed(1)} days_with_any=${daysWithAny("captured")}/${DAYS}`,
    `old_opened total=${total("old_opened")} days_with_any=${daysWithAny("old_opened")}/${DAYS}`,
  ].join("\n");
}

if (import.meta.main) {
  const path = join(process.env.DATA_DIR ?? "data", "app.db");
  // No database yet: an empty in-memory one gives the same format with zeros, and creates no file.
  const db = openDb(existsSync(path) ? path : ":memory:");
  console.log(statsReport(db));
  db.close();
}
