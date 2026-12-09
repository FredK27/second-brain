// The home screen's view of today's daily note, kept free of React so `bun test` covers it.

import type { NoteFile } from "./capture";

/** Today's note as /api/today answers it, with `unreadable` naming it when its file couldn't be read. */
export type TodayNote = NoteFile & { unreadable?: string[] };

/** What the screen shows: the last note it got, and why the latest reload failed ("" when it didn't). */
export type TodayView = { note: TodayNote | null; error: string };

/** Asks the server for today's daily note. */
export async function fetchToday(
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; note: TodayNote } | { ok: false; error: string }> {
  let res: Response;
  try {
    res = await fetchFn("/api/today");
  } catch (err) {
    return { ok: false, error: `Could not load today's note: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as Partial<TodayNote> | null;
  if (!res.ok || typeof body?.note !== "string" || typeof body.text !== "string") {
    return { ok: false, error: `Could not load today's note: ${res.status} ${res.statusText}` };
  }
  const unreadable = Array.isArray(body.unreadable) ? body.unreadable : undefined;
  return { ok: true, note: { note: body.note, text: body.text, unreadable } };
}

/**
 * Returns `refresh()`, which loads today's note into `show` (on first render, at local midnight, and
 * on focus or visibility), and `saved(file, into)`, which takes a saved capture's note. It is the same
 * latest-wins rule as `createHabit`, with a saved capture counting as the newest answer: a slower
 * reload asked before it never replaces it. A failed reload keeps the note on screen and says why; the
 * next one that succeeds clears that.
 */
export function createToday(
  show: (view: TodayView) => void,
  fetchFn: typeof fetch = fetch,
): { refresh: () => Promise<void>; saved: (file: NoteFile, into?: string) => void } {
  let latest = 0;
  let view: TodayView = { note: null, error: "" };
  return {
    refresh: async () => {
      const asked = ++latest;
      const answer = await fetchToday(fetchFn);
      if (asked !== latest) return;
      view = answer.ok ? { note: answer.note, error: "" } : { note: view.note, error: answer.error };
      show(view);
    },
    saved: (file, into) => {
      // A capture without a target went into today's note (rolling it over at midnight); one into a
      // named note belongs here only when that note is today's. A capture elsewhere leaves a pending
      // reload of today to land.
      if (into !== undefined && view.note?.note !== file.note) return;
      latest++;
      view = { note: file, error: "" };
      show(view);
    },
  };
}
