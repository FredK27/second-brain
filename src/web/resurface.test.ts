import { expect, test } from "bun:test";
import { type ResurfaceView, createResurface, fetchResurfaced } from "./resurface";

const fake = (fn: (url: string) => Promise<Response>) => fn as unknown as typeof fetch;

test("the day's old notes come from the server", async () => {
  const urls: string[] = [];
  const fetchFn = fake(async (url) => {
    urls.push(url);
    return Response.json({ notes: ["2026-10-01", "2026-10-09", "2026-10-15"], unreadable: [] });
  });
  expect(await fetchResurfaced(fetchFn)).toEqual({
    ok: true,
    notes: ["2026-10-01", "2026-10-09", "2026-10-15"],
    unreadable: [],
  });
  expect(urls).toEqual(["/api/resurfaced"]);
});

test("the old notes carry the notes the server could not read", async () => {
  const fetchFn = fake(async () => Response.json({ notes: ["2026-10-01"], unreadable: ["Locked"] }));
  expect(await fetchResurfaced(fetchFn)).toEqual({ ok: true, notes: ["2026-10-01"], unreadable: ["Locked"] });
});

test("failing to load old notes shows the server's error, its status, or why the app could not be reached", async () => {
  const failed = fake(async () => Response.json({ error: "Could not load old notes: EACCES" }, { status: 500 }));
  expect(await fetchResurfaced(failed)).toEqual({ ok: false, error: "Could not load old notes: EACCES" });
  const broken = fake(async () => new Response("oops", { status: 502, statusText: "Bad Gateway" }));
  expect(await fetchResurfaced(broken)).toEqual({ ok: false, error: "Could not load old notes: 502 Bad Gateway" });
  const offline = fake(async () => {
    throw new Error("offline");
  });
  expect(await fetchResurfaced(offline)).toEqual({ ok: false, error: "Could not reach the app: offline" });
});

/** A fake server whose answer can change, counting the requests it gets. */
function server(answer: () => Response) {
  const s: { gets: number; fetchFn: typeof fetch } = { gets: 0, fetchFn: fake(async () => (s.gets++, answer())) };
  return s;
}

/** Runs `body` with the local time zone set to `zone`, then restores the zone in effect before. */
async function inZone(zone: string, body: () => Promise<void>) {
  const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = zone;
  try {
    await body();
  } finally {
    process.env.TZ = before;
  }
}

test("old notes load once per local day, and again after local midnight, not UTC's", async () => {
  await inZone("America/New_York", async () => {
    let notes = ["2026-10-01", "2026-10-09", "2026-10-15"];
    const s = server(() => Response.json({ notes, unreadable: [] }));
    let at = new Date("2026-11-01T23:30:00-05:00"); // local Nov 1, already Nov 2 in UTC
    const shown: ResurfaceView[] = [];
    const refresh = createResurface((v) => shown.push(v), s.fetchFn, () => at);
    await refresh();
    expect(s.gets).toBe(1);
    at = new Date("2026-11-01T23:50:00-05:00"); // the same local day
    await refresh();
    expect(s.gets).toBe(1);
    notes = ["2026-10-02", "2026-10-10", "2026-10-16"];
    at = new Date("2026-11-02T00:10:00-05:00"); // past local midnight, still the same UTC day
    await refresh();
    expect(s.gets).toBe(2);
    expect(shown).toEqual([
      { ok: true, notes: ["2026-10-01", "2026-10-09", "2026-10-15"], unreadable: [] },
      { ok: true, notes: ["2026-10-02", "2026-10-10", "2026-10-16"], unreadable: [] },
    ]);
  });
});

test("two refreshes on the same day before the first answers make one request", async () => {
  const s = server(() => Response.json({ notes: ["2026-10-01"], unreadable: [] }));
  const refresh = createResurface(() => {}, s.fetchFn);
  await Promise.all([refresh(), refresh()]);
  expect(s.gets).toBe(1);
});
