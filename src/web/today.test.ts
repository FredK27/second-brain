import { expect, test } from "bun:test";
import { type TodayView, createToday, fetchToday } from "./today";

const nov5 = { note: "2026-11-05", text: "# 2026-11-05\n\n" };
const captured = { note: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n" };
const failed = () => new Response("oops", { status: 500, statusText: "Internal Server Error" });
const failure = "Could not load today's note: 500 Internal Server Error";
const malformed = "Could not load today's note: 200 ";

/** A fetch whose answers the test gives by hand, in any order: `answer[i]` answers the i-th request. */
function held() {
  const answer: ((res: Response) => void)[] = [];
  const fetchFn = (() => new Promise<Response>((resolve) => answer.push(resolve))) as unknown as typeof fetch;
  return { fetchFn, answer };
}

function today(fetchFn: typeof fetch) {
  const shown: TodayView[] = [];
  return { shown, ...createToday((view) => shown.push(view), fetchFn) };
}

test("today's note comes from the server, and a failed or unreachable load says why", async () => {
  const urls: string[] = [];
  const ok = (async (url: string) => (urls.push(url), Response.json({ ...nov5, unreadable: ["2026-11-05"] }))) as unknown as typeof fetch;
  expect(await fetchToday(ok)).toEqual({ ok: true, note: { ...nov5, unreadable: ["2026-11-05"] } });
  expect(urls).toEqual(["/api/today"]);
  expect(await fetchToday((async () => failed()) as unknown as typeof fetch)).toEqual({ ok: false, error: failure });
  const offline = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  expect(await fetchToday(offline)).toEqual({ ok: false, error: "Could not load today's note: offline" });
});

test("an OK answer without a string note and text is a failed load", async () => {
  const bodies = [
    Response.json({ text: nov5.text }),
    Response.json({ note: nov5.note }),
    Response.json({ ...nov5, note: 5 }),
    Response.json({ ...nov5, text: null }),
    new Response("<html>not json</html>"),
  ];
  for (const res of bodies) {
    expect(await fetchToday((async () => res) as unknown as typeof fetch)).toEqual({ ok: false, error: malformed });
  }
});

test("a failed reload keeps the note on screen and says why; the next one that succeeds clears it", async () => {
  const { fetchFn, answer } = held();
  const t = today(fetchFn);
  const load = (res: Response) => {
    const done = t.refresh();
    answer.at(-1)!(res);
    return done;
  };
  await load(Response.json(nov5));
  await load(failed());
  expect(t.shown.at(-1)).toEqual({ note: nov5, error: failure });
  await load(Response.json({ note: nov5.note }));
  expect(t.shown.at(-1)).toEqual({ note: nov5, error: malformed });
  await load(Response.json(captured));
  expect(t.shown.at(-1)).toEqual({ note: captured, error: "" });
});

test("a reload asked before a capture and answered after it never replaces the capture", async () => {
  const { fetchFn, answer } = held();
  const t = today(fetchFn);
  const reload = t.refresh();
  t.saved(captured);
  answer[0]!(Response.json(nov5));
  await reload;
  expect(t.shown).toEqual([{ note: captured, error: "" }]);
});

test("a reload asked before a capture that fails after it shows no error", async () => {
  const { fetchFn, answer } = held();
  const t = today(fetchFn);
  const reload = t.refresh();
  t.saved(captured);
  answer[0]!(failed());
  await reload;
  expect(t.shown).toEqual([{ note: captured, error: "" }]);
});

test("a capture into another note leaves today's view alone, and a reload pending meanwhile still lands", async () => {
  const { fetchFn, answer } = held();
  const t = today(fetchFn);
  const first = t.refresh();
  answer[0]!(Response.json(nov5));
  await first;
  const midnight = t.refresh();
  t.saved({ note: "Ideas", text: "# Ideas\n\n- 2026-11-05 09:07 hi\n" }, "Ideas");
  expect(t.shown).toEqual([{ note: nov5, error: "" }]);
  const nov6 = { note: "2026-11-06", text: "# 2026-11-06\n\n" };
  answer[1]!(Response.json(nov6));
  await midnight;
  expect(t.shown.at(-1)).toEqual({ note: nov6, error: "" });
});

test("a capture into today's note by name shows; one without a target replaces another day's note", async () => {
  const { fetchFn, answer } = held();
  const t = today(fetchFn);
  const first = t.refresh();
  answer[0]!(Response.json(nov5));
  await first;
  t.saved(captured, "2026-11-05");
  expect(t.shown.at(-1)).toEqual({ note: captured, error: "" });
  const nov6 = { note: "2026-11-06", text: "# 2026-11-06\n\n- 00:10 hi\n" };
  t.saved(nov6); // the first capture after midnight rolls today over
  expect(t.shown.at(-1)).toEqual({ note: nov6, error: "" });
});

test("of two reloads, a slower first answer never replaces the second", async () => {
  const { fetchFn, answer } = held();
  const t = today(fetchFn);
  const first = t.refresh();
  const second = t.refresh();
  answer[1]!(Response.json(captured));
  await second;
  answer[0]!(Response.json(nov5));
  await first;
  expect(t.shown).toEqual([{ note: captured, error: "" }]);
});
