// The search box's rules, kept free of React so `bun test` covers them.

/** A note containing the searched word: its id and its matching lines (as the server's SearchHit). */
export type SearchHit = { note: string; lines: string[] };

/**
 * One page of a search, as the server's SearchPage: hits newest first, the total, whether more follow,
 * the cursor that asks for the next page (null on the last), and the notes the server could not read.
 */
export type SearchPage = { total: number; hits: SearchHit[]; more: boolean; next: string | null; unreadable: string[] };

/** What to tell the owner about notes the server skipped because it could not read them, or null for none. */
export function unreadableMessage(ids: string[]): string | null {
  return ids.length ? `Some notes could not be read, so they are not included: ${ids.join(", ")}.` : null;
}

/**
 * What the screen shows for a query: the pages shown so far, joined, with the latest total and why
 * the last Show more failed; or why it could not search.
 */
export type SearchView = { query: string } & (
  | ({ ok: true; moreError?: string } & SearchPage)
  | { ok: false; error: string }
);

type Answer = ({ ok: true } & SearchPage) | { ok: false; error: string };

/** Asks the server for one page of the notes containing `query`: the first, or the one after the cursor `before`. */
export async function fetchSearch(query: string, before?: string, fetchFn: typeof fetch = fetch): Promise<Answer> {
  const url = `/api/search?q=${encodeURIComponent(query)}${before === undefined ? "" : `&before=${encodeURIComponent(before)}`}`;
  let res: Response;
  try {
    res = await fetchFn(url);
  } catch (err) {
    return { ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as Partial<SearchPage> & { error?: string } | null;
  if (!res.ok || !Array.isArray(body?.hits) || typeof body.total !== "number" || typeof body.more !== "boolean") {
    return { ok: false, error: body?.error ?? `Could not search: ${res.status} ${res.statusText}` };
  }
  const unreadable = Array.isArray(body.unreadable) ? body.unreadable : [];
  const next = typeof body.next === "string" ? body.next : null;
  return { ok: true, total: body.total, hits: body.hits, more: body.more, next, unreadable };
}

type Show = (update: SearchView | null | ((prev: SearchView | null) => SearchView | null)) => void;

/**
 * Returns `search(query)` and `more(view)`, the whole search action. `search` shows the first page of
 * a query; a blank query clears the results without asking the server. `more` adds the next page to
 * the results on screen, or keeps them with why it failed, and answers whether it showed anything.
 * Only the latest request's answer is shown, so a slow answer for "ca" never replaces the answer for
 * "cat", and a page of an earlier query is never added to a later one.
 */
export function createSearch(show: Show, fetchFn: typeof fetch = fetch) {
  let latest = 0;
  const search = async (query: string): Promise<void> => {
    const request = ++latest;
    if (!query.trim()) return show(null);
    const answer = await fetchSearch(query, undefined, fetchFn);
    if (request === latest) show({ query, ...answer });
  };
  const more = async (view: SearchView & { ok: true }): Promise<boolean> => {
    const request = ++latest;
    const answer = await fetchSearch(view.query, view.next ?? undefined, fetchFn);
    if (request !== latest) return false;
    show((prev) => {
      if (!prev?.ok) return prev; // the guard above already dropped an answer for an earlier query
      if (!answer.ok) return { ...prev, moreError: answer.error };
      return { ...prev, hits: [...prev.hits, ...answer.hits], total: answer.total, more: answer.more, next: answer.next, unreadable: answer.unreadable, moreError: undefined };
    });
    return true;
  };
  return { search, more };
}

/** The line above the results: how many notes contain the query. */
export function countMessage(total: number, query: string): string {
  const q = query.trim();
  if (total === 0) return `No notes contain “${q}”.`;
  return total === 1 ? `1 note contains “${q}”.` : `${total} notes contain “${q}”.`;
}
