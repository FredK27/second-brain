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

/**
 * What the capture box holds once a save answers. A failure keeps the typed text so nothing is
 * lost; a success clears it, unless more was typed while saving.
 */
export function textAfterCapture(result: CaptureResult, sent: string, current: string): string {
  return result.ok && current === sent ? "" : current;
}
