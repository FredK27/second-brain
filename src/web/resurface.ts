// The home screen's old notes, kept free of React so `bun test` covers them.

/** How many old notes the server picks a day: the same number as RESURFACE_COUNT in src/server/notes.ts. */
const RESURFACE_COUNT = 3;

/** What the screen shows for the day's old notes: their ids, or why they could not be loaded. */
export type ResurfaceView = { ok: true; notes: string[] } | { ok: false; error: string };

/** Asks the server for the day's old notes. Seeing them counts nothing; opening one goes through `open`. */
export async function fetchResurfaced(fetchFn: typeof fetch = fetch): Promise<ResurfaceView> {
  let res: Response;
  try {
    res = await fetchFn("/api/resurfaced");
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as string[] | { error?: string } | null;
  if (!res.ok || !Array.isArray(body)) {
    const error = (body as { error?: string } | null)?.error;
    return { ok: false, error: error ?? `Could not load old notes: ${res.status} ${res.statusText}` };
  }
  return { ok: true, notes: body };
}

/** What to say when the list is short because there are not enough old notes; null when it is full. */
export function resurfaceMessage(count: number): string | null {
  if (count >= RESURFACE_COUNT) return null;
  if (count === 0) return "No notes older than 7 days yet.";
  return count === 1 ? "Only 1 note is older than 7 days." : `Only ${count} notes are older than 7 days.`;
}
