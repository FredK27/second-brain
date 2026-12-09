// The home screen's capture habit line, kept free of React so `bun test` covers it. The numbers
// come from the server, which counts them as `bun run stats` does; this only asks for and words them.

/** What the screen shows: today's capture count and the streak, or why they could not be loaded. */
export type HabitView = { ok: true; today: number; streak: number } | { ok: false; error: string };

/** Asks the server for today's capture count and the capture streak. */
export async function fetchHabit(fetchFn: typeof fetch = fetch): Promise<HabitView> {
  let res: Response;
  try {
    res = await fetchFn("/api/habit");
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as { today?: unknown; streak?: unknown; error?: string } | null;
  if (!res.ok || typeof body?.today !== "number" || typeof body.streak !== "number") {
    return { ok: false, error: body?.error ?? `Could not load today's count: ${res.status} ${res.statusText}` };
  }
  return { ok: true, today: body.today, streak: body.streak };
}

/** The line under the capture box. */
export function habitLine(today: number, streak: number): string {
  return `Today: ${today} captured · Streak: ${streak} ${streak === 1 ? "day" : "days"}`;
}

/**
 * Returns `refresh()`, which loads the numbers into `show`. It asks every time it is called (after
 * each capture, at local midnight, and on focus or visibility, which is how a page left open picks up
 * a new day), and shows only the answer to the latest request, so a slow older answer never replaces
 * a newer count.
 */
export function createHabit(show: (view: HabitView) => void, fetchFn: typeof fetch = fetch): () => Promise<void> {
  let latest = 0;
  return async () => {
    const asked = ++latest;
    const view = await fetchHabit(fetchFn);
    if (asked === latest) show(view);
  };
}
