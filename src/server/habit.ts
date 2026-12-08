// The capture habit the bet measures: how many thoughts were captured today and how many days in a
// row have had one. Counted from `note_captured` events, exactly as `bun run stats` counts them, and
// over the same local-day walk, so the home screen and stats cannot disagree.
import type { Database } from "bun:sqlite";
import { type EventType, countEvents, eventDays } from "./db";
import { localDate } from "./notes";

const CAPTURED = "note_captured" satisfies EventType;

/** The `n` local dates ending with `today`, oldest first. Calendar arithmetic, so DST changes don't skip or repeat a day. */
export function lastDays(today: Date, n: number): string[] {
  return Array.from({ length: n }, (_, i) =>
    localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1 - i))),
  );
}

/**
 * How many local days in a row, back from `now`'s, are in `days`. Today counts once it is in `days`;
 * until then the streak counts up to yesterday, so it doesn't drop to 0 every morning.
 */
export function captureStreak(days: Set<string>, now: Date): number {
  // A streak is never longer than the number of days, so this walk always reaches its start.
  const back = lastDays(now, days.size + 1).reverse(); // today first
  const from = days.has(back[0]!) ? 0 : 1;
  let streak = 0;
  while (days.has(back[from + streak]!)) streak++;
  return streak;
}

/** Today's capture count (the `captured` stats shows for today) and the capture streak, as of `now`. */
export function captureHabit(db: Database, now = new Date()): { today: number; streak: number } {
  return {
    today: countEvents(db, { day: localDate(now) })[CAPTURED],
    streak: captureStreak(eventDays(db, CAPTURED), now),
  };
}
