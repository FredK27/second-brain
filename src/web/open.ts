// Opening a note, kept free of React so `bun test` covers it.

/** One note: its id and its text (as the server's Note). */
export type Note = { note: string; text: string };

/** What the screen shows for an opened note: the note, or why it could not be opened. */
export type OpenView = { ok: true; note: Note } | { ok: false; error: string };

/** Asks the server for the note named `id`. The server counts the open when the note is old. */
export async function fetchNote(id: string, fetchFn: typeof fetch = fetch): Promise<OpenView> {
  let res: Response;
  try {
    res = await fetchFn(`/api/notes/${encodeURIComponent(id)}`);
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as (Note & { error?: string }) | null;
  if (!res.ok || typeof body?.text !== "string") {
    return { ok: false, error: body?.error ?? `Could not open: ${res.status} ${res.statusText}` };
  }
  return { ok: true, note: { note: body.note, text: body.text } };
}

/** Returns `open(id)`. Only the latest open's answer is shown, so the note clicked last is the one shown. */
export function createOpen(show: (view: OpenView) => void, fetchFn: typeof fetch = fetch) {
  let latest = 0;
  return async (id: string): Promise<void> => {
    const request = ++latest;
    const view = await fetchNote(id, fetchFn);
    if (request === latest) show(view);
  };
}
