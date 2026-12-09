// The home screen's old notes, kept free of React so `bun test` covers them.

/** How many old notes the server picks a day: the same number as RESURFACE_COUNT in src/server/notes.ts. */
const RESURFACE_COUNT = 3;

/**
 * What the screen shows for the day's old notes: their ids and the notes skipped because they could
 * not be read, or why they could not be loaded.
 */
export type ResurfaceView = { ok: true; notes: string[]; unreadable: string[] } | { ok: false; error: string };

/** Asks the server for the day's old notes. Seeing them counts nothing; opening one goes through `open`. */
export async function fetchResurfaced(fetchFn: typeof fetch = fetch): Promise<ResurfaceView> {
  let res: Response;
  try {
    res = await fetchFn("/api/resurfaced");
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as { notes?: string[]; unreadable?: string[]; error?: string } | null;
  if (!res.ok || !Array.isArray(body?.notes)) {
    return { ok: false, error: body?.error ?? `Could not load old notes: ${res.status} ${res.statusText}` };
  }
  const unreadable = Array.isArray(body.unreadable) ? body.unreadable : [];
  return { ok: true, notes: body.notes, unreadable };
}

/**
 * Returns `refresh()`, which loads the day's old notes into `show` once per local day: on the first
 * call, and again only when the local date has changed since the last request, so a page left open
 * past midnight picks up the new day's notes (at local midnight, or on focus or visibility) without a
 * reload and without polling. A failed load shows its error and is not retried that day, as on first
 * load.
 */
export function createResurface(
  show: (view: ResurfaceView) => void,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): () => Promise<void> {
  let day: string | null = null;
  return async () => {
    const asked = now().toDateString(); // the local calendar day; only compared, never shown or sent
    if (asked === day) return;
    day = asked; // taken before the request, so focus and visibilitychange firing together ask once
    show(await fetchResurfaced(fetchFn));
  };
}

/** What to say when the list is short because there are not enough old notes; null when it is full. */
export function resurfaceMessage(count: number): string | null {
  if (count >= RESURFACE_COUNT) return null;
  if (count === 0) return "No notes older than 7 days yet.";
  return count === 1 ? "Only 1 note is older than 7 days." : `Only ${count} notes are older than 7 days.`;
}
