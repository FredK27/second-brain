import { expect, test } from "bun:test";
import { type HabitView, createHabit, fetchHabit, habitLine } from "./habit";

const fake = (fn: (url: string) => Promise<Response>) => fn as unknown as typeof fetch;

test("the line says how many were captured today and the streak, with day singular only for 1", () => {
  expect(habitLine(0, 0)).toBe("Today: 0 captured · Streak: 0 days");
  expect(habitLine(0, 1)).toBe("Today: 0 captured · Streak: 1 day");
  expect(habitLine(3, 4)).toBe("Today: 3 captured · Streak: 4 days");
});

test("the numbers come from the server", async () => {
  const urls: string[] = [];
  const fetchFn = fake(async (url) => (urls.push(url), Response.json({ today: 3, streak: 4 })));
  expect(await fetchHabit(fetchFn)).toEqual({ ok: true, today: 3, streak: 4 });
  expect(urls).toEqual(["/api/habit"]);
});

test("failing to load the numbers shows the server's error, its status, or why the app could not be reached", async () => {
  const failed = fake(async () => Response.json({ error: "Could not count captures: the app's data could not be read." }, { status: 500 }));
  expect(await fetchHabit(failed)).toEqual({ ok: false, error: "Could not count captures: the app's data could not be read." });
  const broken = fake(async () => new Response("oops", { status: 502, statusText: "Bad Gateway" }));
  expect(await fetchHabit(broken)).toEqual({ ok: false, error: "Could not load today's count: 502 Bad Gateway" });
  const offline = fake(async () => {
    throw new Error("offline");
  });
  expect(await fetchHabit(offline)).toEqual({ ok: false, error: "Could not reach the app: offline" });
});

test("an older answer that arrives after a newer one is not shown", async () => {
  const pending: ((r: Response) => void)[] = [];
  const fetchFn = fake(() => new Promise<Response>((resolve) => pending.push(resolve)));
  const shown: HabitView[] = [];
  const refresh = createHabit((v) => shown.push(v), fetchFn);
  const first = refresh();
  const second = refresh();
  pending[1]!(Response.json({ today: 2, streak: 1 }));
  await second;
  pending[0]!(Response.json({ today: 1, streak: 1 }));
  await first;
  expect(shown).toEqual([{ ok: true, today: 2, streak: 1 }]);
});
