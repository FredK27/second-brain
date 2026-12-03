// Opening a note, and following a `[[link]]` to one, kept free of React so `bun test` covers it.

import type { NoteFile } from "./capture";

/**
 * One note as the server answers it: its id, its text, the ids of the notes that link to it, and of
 * the notes that could not be read to find them.
 */
export type Note = NoteFile & { backlinks: string[]; unreadable: string[] };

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
  const unreadable = Array.isArray(body.unreadable) ? body.unreadable : [];
  return { ok: true, note: { note: body.note, text: body.text, backlinks: body.backlinks, unreadable } };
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
 * A note's text without its first line (and the blank lines after it) when that line is the heading
 * `# <title>`, exactly the title the panel shows: otherwise the title would appear twice. A first
 * line that says anything else, such as a heading edited by hand, is kept.
 */
export function withoutHeading(text: string, title: string): string {
  const end = text.indexOf("\n");
  const first = end === -1 ? text : text.slice(0, end);
  if (first.trimEnd() !== `# ${title}`) return text;
  return end === -1 ? "" : text.slice(end + 1).replace(/^(\r?\n)+/, "");
}
