// The search box's rules, kept free of React so `bun test` covers them.

/** A note containing the searched word: its id and its matching lines (as the server's SearchHit). */
export type SearchHit = { note: string; lines: string[] };

/** What the screen shows for a query: the server's hits, or why it could not search. */
export type SearchView = { query: string } & ({ ok: true; hits: SearchHit[] } | { ok: false; error: string });

/** Asks the server for every note containing `query`. */
export async function fetchSearch(query: string, fetchFn: typeof fetch = fetch): Promise<SearchView> {
  let res: Response;
  try {
    res = await fetchFn(`/api/search?q=${encodeURIComponent(query)}`);
  } catch (err) {
    return { query, ok: false, error: `Could not reach the app: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as SearchHit[] | { error?: string } | null;
  if (!res.ok || !Array.isArray(body)) {
    const error = (body as { error?: string } | null)?.error;
    return { query, ok: false, error: error ?? `Could not search: ${res.status} ${res.statusText}` };
  }
  return { query, ok: true, hits: body };
}

/**
 * Returns `search(query)`, the whole search action. A blank query clears the results without asking
 * the server. Only the latest query's answer is shown, so a slow answer for "ca" never replaces the
 * answer for "cat".
 */
export function createSearch(show: (view: SearchView | null) => void, fetchFn: typeof fetch = fetch) {
  let latest = 0;
  return async (query: string): Promise<void> => {
    const request = ++latest;
    if (!query.trim()) return show(null);
    const view = await fetchSearch(query, fetchFn);
    if (request === latest) show(view);
  };
}
