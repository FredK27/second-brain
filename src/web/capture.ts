// The capture box's rules, kept free of React so `bun test` covers them.

import type { Note, OpenView } from "./open";

/** A note and its text, as the server answers today's note: its id, as spelled on disk, and its text. */
export type NoteFile = { note: string; text: string };

type KeyLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
};

/** True when a key press should open the capture box: a bare `n`, and no text field has focus. */
export function isCaptureKey(e: KeyLike): boolean {
  if (e.key !== "n" || e.ctrlKey || e.metaKey || e.altKey) return false;
  const target = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  if (target?.isContentEditable) return false;
  return !["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
}

/**
 * A saved capture answers the note written to with its backlinks and unreadable notes, as opening it
 * does, or without them when the server could not read them.
 */
export type CaptureResult =
  | { ok: true; note: NoteFile & { backlinks?: string[]; unreadable?: string[] } }
  | { ok: false; error: string };

/**
 * Sends one capture into the note `into` names, or into today's daily note without one. On failure
 * the caller keeps the typed text and shows `error`.
 */
export async function submitCapture(text: string, into?: string, fetchFn: typeof fetch = fetch): Promise<CaptureResult> {
  if (!text.trim()) return { ok: false, error: "Nothing to save" };
  let res: Response;
  try {
    res = await fetchFn("/api/captures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, note: into }), // JSON leaves `note` out when there is none
    });
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as (Note & { error?: string }) | null;
  if (!res.ok || typeof body?.note !== "string" || typeof body.text !== "string") {
    return { ok: false, error: body?.error ?? `Could not save: ${res.status} ${res.statusText}` };
  }
  const backlinks = Array.isArray(body.backlinks) ? body.backlinks : undefined;
  const unreadable = Array.isArray(body.unreadable) ? body.unreadable : undefined;
  return { ok: true, note: { note: body.note, text: body.text, backlinks, unreadable } };
}

/** The screen state a save updates: React's setters, so text updates see the box as it is now. */
export type CaptureBox = {
  setText: (update: (current: string) => string) => void;
  setToday: (update: (today: NoteFile | null) => NoteFile | null) => void;
  setOpened: (update: (opened: OpenView | null) => OpenView | null) => void;
  setError: (error: string) => void;
};

/**
 * Returns `save(text, into)`, the whole capture action: into the note `into` names, or into today's
 * daily note without one. One save runs at a time, so pressing Enter again before the first answers
 * saves nothing more. A failure keeps the typed text and shows the error; a success shows the
 * server's note wherever that note is on screen and clears the box, unless more was typed while saving.
 */
export function createCapture(
  box: CaptureBox,
  fetchFn: typeof fetch = fetch,
): (text: string, into?: string) => Promise<void> {
  let saving = false;
  return async (text, into) => {
    if (saving) return;
    saving = true;
    const result = await submitCapture(text, into, fetchFn);
    saving = false;
    if (!result.ok) return box.setError(result.error);
    // The server's copy of the note and its backlinks, never one taken before the request; without
    // backlinks in the answer, the open's backlinks and unreadable notes stay, so both always come
    // from one read. Views are matched by id, so a note opened while the save was in flight is left alone.
    // Today's view takes only the note and text: the answer's `unreadable` is about its backlinks, and
    // a saved capture means today's file was read, so a notice that it couldn't be is cleared.
    const saved = result.note;
    const file = { note: saved.note, text: saved.text };
    if (into === undefined) box.setToday(() => file); // also rolls over to a new day at midnight
    else {
      box.setToday((today) => (today?.note === file.note ? file : today));
      const links = saved.backlinks && { backlinks: saved.backlinks, unreadable: saved.unreadable ?? [] };
      const note = { note: saved.note, text: saved.text, ...links };
      box.setOpened((o) => (o?.ok && o.note.note === saved.note ? { ok: true, note: { ...o.note, ...note } } : o));
    }
    box.setText((current) => (current === text ? "" : current));
    box.setError("");
  };
}
