import { expect, test } from "bun:test";
import { type OpenView, createOpen, fetchNote } from "./open";

const fake = (fn: (url: string) => Promise<Response>) => fn as unknown as typeof fetch;
const note = { note: "2026-11-04", text: "# 2026-11-04\n\n- 09:30 cat nap\n" };

test("opening a note asks the server for it by id and shows its text", async () => {
  const urls: string[] = [];
  const fetchFn = fake(async (url) => {
    urls.push(url);
    return Response.json(note);
  });
  expect(await fetchNote("2026-11-04", fetchFn)).toEqual({ ok: true, note });
  await fetchNote("Ideas & plans", fetchFn);
  expect(urls).toEqual(["/api/notes/2026-11-04", "/api/notes/Ideas%20%26%20plans"]);
});

test("a failed open shows the server's error, its status, or why the app could not be reached", async () => {
  const missing = fake(async () => Response.json({ error: "No note named “x”" }, { status: 404 }));
  expect(await fetchNote("x", missing)).toEqual({ ok: false, error: "No note named “x”" });
  const broken = fake(async () => new Response("oops", { status: 502, statusText: "Bad Gateway" }));
  expect(await fetchNote("x", broken)).toEqual({ ok: false, error: "Could not open: 502 Bad Gateway" });
  const offline = fake(async () => {
    throw new Error("offline");
  });
  expect(await fetchNote("x", offline)).toEqual({ ok: false, error: "Could not reach the app: offline" });
});

test("a slow answer for an earlier click never replaces the note clicked last", async () => {
  const answers: Record<string, (r: Response) => void> = {};
  const shown: OpenView[] = [];
  const open = createOpen(
    (view) => shown.push(view),
    fake((url) => new Promise((resolve) => (answers[url] = resolve))),
  );
  const first = open("2026-11-01");
  const second = open("2026-11-04");
  answers["/api/notes/2026-11-04"]!(Response.json(note));
  await second;
  answers["/api/notes/2026-11-01"]!(Response.json({ note: "2026-11-01", text: "older" }));
  await first;
  expect(shown).toEqual([{ ok: true, note }]);
});
