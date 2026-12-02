// The capture box's rules, kept free of React so `bun test` covers them.

export type DailyNote = { date: string; text: string };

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

export type CaptureResult = { ok: true; note: DailyNote } | { ok: false; error: string };

/** Sends one capture. On failure the caller keeps the typed text and shows `error`. */
export async function submitCapture(text: string, fetchFn: typeof fetch = fetch): Promise<CaptureResult> {
  if (!text.trim()) return { ok: false, error: "Nothing to save" };
  let res: Response;
  try {
    res = await fetchFn("/api/captures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as (DailyNote & { error?: string }) | null;
  if (!res.ok || !body) return { ok: false, error: body?.error ?? `Could not save: ${res.status} ${res.statusText}` };
  return { ok: true, note: body };
}

/** The screen state a save updates: React's setters, so text updates see the box as it is now. */
export type CaptureBox = {
  setText: (update: (current: string) => string) => void;
  setNote: (note: DailyNote) => void;
  setError: (error: string) => void;
};

/**
 * Returns `save(text)`, the whole capture action. One save runs at a time, so pressing Enter again
 * before the first answers saves nothing more. A failure keeps the typed text and shows the error;
 * a success shows the server's note and clears the box, unless more was typed while saving.
 */
export function createCapture(box: CaptureBox, fetchFn: typeof fetch = fetch): (text: string) => Promise<void> {
  let saving = false;
  return async (text) => {
    if (saving) return;
    saving = true;
    const result = await submitCapture(text, fetchFn);
    saving = false;
    if (!result.ok) return box.setError(result.error);
    box.setNote(result.note); // the server's copy of the note, never one taken before the request
    box.setText((current) => (current === text ? "" : current));
    box.setError("");
  };
}
