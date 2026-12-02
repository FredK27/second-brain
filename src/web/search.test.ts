import { expect, test } from "bun:test";
import { type SearchView, createSearch, fetchSearch } from "./search";

const fake = (fn: (url: string) => Promise<Response>) => fn as unknown as typeof fetch;
const hits = [{ note: "2026-11-04", lines: ["- 09:30 cat nap"] }];

test("a search asks the server for the query and shows its hits", async () => {
  const urls: string[] = [];
  const fetchFn = fake(async (url) => {
    urls.push(url);
    return Response.json(hits);
  });
  expect(await fetchSearch("cat & dog", fetchFn)).toEqual({ query: "cat & dog", ok: true, hits });
  expect(urls).toEqual(["/api/search?q=cat%20%26%20dog"]);
});

test("a failed search shows the server's error, or why the app could not be reached", async () => {
  const failing = fake(async () => Response.json({ error: "Could not search: EACCES" }, { status: 500 }));
  expect(await fetchSearch("cat", failing)).toEqual({ query: "cat", ok: false, error: "Could not search: EACCES" });
  const offline = fake(async () => {
    throw new Error("offline");
  });
  expect(await fetchSearch("cat", offline)).toEqual({ query: "cat", ok: false, error: "Could not reach the app: offline" });
});

test("a blank query clears the results without asking the server", async () => {
  const shown: (SearchView | null)[] = [];
  let calls = 0;
  const search = createSearch(
    (view) => shown.push(view),
    fake(async () => {
      calls++;
      return Response.json(hits);
    }),
  );
  await search("  ");
  expect(shown).toEqual([null]);
  expect(calls).toBe(0);
});

test("a slow answer for an earlier query never replaces the latest one", async () => {
  const answers: Record<string, (r: Response) => void> = {};
  const fetchFn = fake((url) => new Promise((resolve) => (answers[url] = resolve)));
  const shown: (SearchView | null)[] = [];
  const search = createSearch((view) => shown.push(view), fetchFn);

  const first = search("ca");
  const second = search("cat");
  answers["/api/search?q=cat"]!(Response.json(hits));
  await second;
  answers["/api/search?q=ca"]!(Response.json([]));
  await first;
  expect(shown).toEqual([{ query: "cat", ok: true, hits }]);
});
