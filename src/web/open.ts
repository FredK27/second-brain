// Opening a note, and following a `[[link]]` to one, kept free of React so `bun test` covers it.

/** One note as the server answers it: its id, its text, and the ids of the notes that link to it. */
export type Note = { note: string; text: string; backlinks: string[] };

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
  if (!res.ok || typeof body?.text !== "string" || !Array.isArray(body.backlinks)) {
    return { ok: false, error: body?.error ?? `Could not open: ${res.status} ${res.statusText}` };
  }
  return { ok: true, note: { note: body.note, text: body.text, backlinks: body.backlinks } };
}

/** Asks the server to make sure the note `[[title]]` links to exists, and answers its id. */
export async function createNote(
  title: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  let res: Response;
  try {
    res = await fetchFn("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as { note?: unknown; error?: string } | null;
  if (!res.ok || typeof body?.note !== "string") {
    return { ok: false, error: body?.error ?? `Could not create: ${res.status} ${res.statusText}` };
  }
  return { ok: true, id: body.note };
}

/**
 * Returns `open(id)` and `follow(title)`, which creates the linked note when it is missing and then
 * opens it. Both share one counter, so only the last click's answer is shown, whichever kind it was.
 */
export function createOpen(show: (view: OpenView) => void, fetchFn: typeof fetch = fetch) {
  let latest = 0;
  const open = async (id: string): Promise<void> => {
    const request = ++latest;
    const view = await fetchNote(id, fetchFn);
    if (request === latest) show(view);
  };
  const follow = async (title: string): Promise<void> => {
    const request = ++latest;
    const made = await createNote(title, fetchFn);
    if (request !== latest) return;
    if (!made.ok) return show(made);
    const view = await fetchNote(made.id, fetchFn);
    if (request === latest) show(view);
  };
  return { open, follow };
}

/**
 * A note's text without its leading `# heading` line (and the blank lines after it): the panel shows
 * the note's name as its title, so the heading would otherwise appear twice.
 */
export function withoutHeading(text: string): string {
  return text.replace(/^# [^\n]*\n+/, "");
}
