import { expect, test } from "bun:test";
import { type OpenView, createNote, createOpen, fetchNote } from "./open";

const fake = (fn: (url: string, init?: RequestInit) => Promise<Response>) => fn as unknown as typeof fetch;
const note = { note: "2026-11-04", text: "# 2026-11-04\n\n- 09:30 cat nap\n", backlinks: ["2026-11-05"], unreadable: [] };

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
  const { open } = createOpen(
    (view) => shown.push(view),
    fake((url) => new Promise((resolve) => (answers[url] = resolve))),
  );
  const first = open("2026-11-01");
  const second = open("2026-11-04");
  answers["/api/notes/2026-11-04"]!(Response.json(note));
  await second;
  answers["/api/notes/2026-11-01"]!(Response.json({ note: "2026-11-01", text: "older", backlinks: [] }));
  await first;
  expect(shown).toEqual([{ ok: true, note }]);
});

test("an answer without backlinks is not a note", async () => {
  const fetchFn = fake(async () => Response.json({ note: "x", text: "x" }));
  expect(await fetchNote("x", fetchFn)).toEqual({ ok: false, error: "Could not open: 200 " });
});

const titled = { note: "Some Title", text: "# Some Title\n\n", backlinks: ["2026-11-05"], unreadable: [] };

test("following a link makes sure its note exists, then opens it by the id the server gave", async () => {
  const calls: string[] = [];
  const shown: OpenView[] = [];
  const fetchFn = fake(async (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${url} ${init?.body ?? ""}`.trim());
    return url === "/api/notes" ? Response.json({ note: "a-b" }, { status: 201 }) : Response.json(titled);
  });
  await createOpen((view) => shown.push(view), fetchFn).follow("a/b");
  expect(calls).toEqual(['POST /api/notes {"title":"a/b"}', "GET /api/notes/a-b"]);
  expect(shown).toEqual([{ ok: true, note: titled }]);
});

test("a link whose note can't be created shows why, and opens nothing", async () => {
  const urls: string[] = [];
  const shown: OpenView[] = [];
  const fetchFn = fake(async (url) => {
    urls.push(url);
    return Response.json({ error: "Could not create: disk full" }, { status: 500 });
  });
  await createOpen((view) => shown.push(view), fetchFn).follow("Some Title");
  expect(urls).toEqual(["/api/notes"]);
  expect(shown).toEqual([{ ok: false, error: "Could not create: disk full" }]);
  const broken = fake(async () => new Response("oops", { status: 502, statusText: "Bad Gateway" }));
  expect(await createNote("x", broken)).toEqual({ ok: false, error: "Could not create: 502 Bad Gateway" });
});

test("only the last click is shown, whether it was a link or a search result", async () => {
  const answers: Record<string, (r: Response) => void> = {};
  const shown: OpenView[] = [];
  const { open, follow } = createOpen(
    (view) => shown.push(view),
    fake((url) => new Promise((resolve) => (answers[url] = resolve))),
  );
  // A slow link never replaces a later open...
  const link = follow("Some Title");
  const result = open("2026-11-04");
  answers["/api/notes/2026-11-04"]!(Response.json(note));
  await result;
  answers["/api/notes"]!(Response.json({ note: "Some Title" }));
  await link;
  expect(shown).toEqual([{ ok: true, note }]);
  // ...and a slow open never replaces a later link.
  const slow = open("2026-11-01");
  const later = follow("Some Title");
  answers["/api/notes"]!(Response.json({ note: "Some Title" }));
  await new Promise((r) => setTimeout(r, 0)); // let follow read the answer and send its GET
  answers["/api/notes/Some%20Title"]!(Response.json(titled));
  await later;
  answers["/api/notes/2026-11-01"]!(Response.json({ note: "2026-11-01", text: "older", backlinks: [] }));
  await slow;
  expect(shown).toEqual([{ ok: true, note }, { ok: true, note: titled }]);
});
