import { expect, test } from "bun:test";
import { type SearchView, countMessage, createSearch, fetchSearch } from "./search";

const fake = (fn: (url: string) => Promise<Response>) => fn as unknown as typeof fetch;
const hits = [{ note: "2026-11-04", lines: ["- 09:30 cat nap"] }];
const page = { total: 1, hits, more: false };

/** A show that applies updates as React's setState does, and keeps every view shown. */
function screen() {
  const shown: (SearchView | null)[] = [];
  const show = (update: SearchView | null | ((prev: SearchView | null) => SearchView | null)) => {
    shown.push(typeof update === "function" ? update(shown.at(-1) ?? null) : update);
  };
  return { shown, show };
}

test("a search asks the server for the query and shows its page", async () => {
  const urls: string[] = [];
  const fetchFn = fake(async (url) => {
    urls.push(url);
    return Response.json(page);
  });
  expect(await fetchSearch("cat & dog", undefined, fetchFn)).toEqual({ ok: true, ...page });
  expect(await fetchSearch("cat", "Bob & Co", fetchFn)).toEqual({ ok: true, ...page });
  expect(urls).toEqual(["/api/search?q=cat%20%26%20dog", "/api/search?q=cat&before=Bob%20%26%20Co"]);
});

test("a failed search shows the server's error, or why the app could not be reached", async () => {
  const failing = fake(async () => Response.json({ error: "Could not search: EACCES" }, { status: 500 }));
  expect(await fetchSearch("cat", undefined, failing)).toEqual({ ok: false, error: "Could not search: EACCES" });
  const offline = fake(async () => {
    throw new Error("offline");
  });
  expect(await fetchSearch("cat", undefined, offline)).toEqual({ ok: false, error: "Could not reach the app: offline" });
  const bare = fake(async () => Response.json(hits)); // not a page
  expect(await fetchSearch("cat", undefined, bare)).toEqual({ ok: false, error: "Could not search: 200 " });
});

test("a blank query clears the results without asking the server", async () => {
  const { shown, show } = screen();
  let calls = 0;
  const { search } = createSearch(
    show,
    fake(async () => {
      calls++;
      return Response.json(page);
    }),
  );
  await search("  ");
  expect(shown).toEqual([null]);
  expect(calls).toBe(0);
});

test("a slow answer for an earlier query never replaces the latest one", async () => {
  const answers: Record<string, (r: Response) => void> = {};
  const fetchFn = fake((url) => new Promise((resolve) => (answers[url] = resolve)));
  const { shown, show } = screen();
  const { search } = createSearch(show, fetchFn);

  const first = search("ca");
  const second = search("cat");
  answers["/api/search?q=cat"]!(Response.json(page));
  await second;
  answers["/api/search?q=ca"]!(Response.json({ total: 0, hits: [], more: false }));
  await first;
  expect(shown).toEqual([{ query: "cat", ok: true, ...page }]);
});

const first = { total: 3, hits: [{ note: "2026-11-04", lines: ["- cat"] }, { note: "2026-11-03", lines: ["- cat"] }], more: true };
const second = { total: 3, hits: [{ note: "2026-11-01", lines: ["- cat"] }], more: false };

test("Show more asks for the page after the last hit shown and adds it, with the new total", async () => {
  const urls: string[] = [];
  const { shown, show } = screen();
  const { search, more } = createSearch(
    show,
    fake(async (url) => {
      urls.push(url);
      return Response.json(url.includes("before=") ? { ...second, total: 4 } : first);
    }),
  );
  await search("cat");
  expect(await more(shown.at(-1) as SearchView & { ok: true })).toBe(true);
  expect(urls.at(-1)).toBe("/api/search?q=cat&before=2026-11-03");
  expect(shown.at(-1)).toEqual({ query: "cat", ok: true, total: 4, hits: [...first.hits, ...second.hits], more: false });
});

test("a page that answers after a new search is dropped, and the new query's first page stays", async () => {
  const answers: Record<string, (r: Response) => void> = {};
  const { shown, show } = screen();
  const { search, more } = createSearch(show, fake((url) => new Promise((resolve) => (answers[url] = resolve))));
  const started = search("cat");
  answers["/api/search?q=cat"]!(Response.json(first));
  await started;

  const paging = more(shown.at(-1) as SearchView & { ok: true });
  const searching = search("dog");
  answers["/api/search?q=dog"]!(Response.json(page));
  await searching;
  answers["/api/search?q=cat&before=2026-11-03"]!(Response.json(second));
  expect(await paging).toBe(false);
  expect(shown.at(-1)).toEqual({ query: "dog", ok: true, ...page });
});

test("a failed Show more keeps the results and Show more, and says why", async () => {
  const { shown, show } = screen();
  const { search, more } = createSearch(
    show,
    fake(async (url) => (url.includes("before=") ? Response.json({ error: "Could not search: EACCES" }, { status: 500 }) : Response.json(first))),
  );
  await search("cat");
  expect(await more(shown.at(-1) as SearchView & { ok: true })).toBe(true);
  expect(shown.at(-1)).toEqual({ query: "cat", ok: true, ...first, moreError: "Could not search: EACCES" });
});

test("the count line says how many notes contain the query", () => {
  expect(countMessage(0, " zebra ")).toBe("No notes contain “zebra”.");
  expect(countMessage(1, "cat")).toBe("1 note contains “cat”.");
  expect(countMessage(858, "coffee")).toBe("858 notes contain “coffee”.");
});
