import { expect, test } from "bun:test";
import { fetchResurfaced } from "./resurface";

const fake = (fn: (url: string) => Promise<Response>) => fn as unknown as typeof fetch;

test("the day's old notes come from the server", async () => {
  const urls: string[] = [];
  const fetchFn = fake(async (url) => {
    urls.push(url);
    return Response.json(["2026-10-01", "2026-10-09", "2026-10-15"]);
  });
  expect(await fetchResurfaced(fetchFn)).toEqual({ ok: true, notes: ["2026-10-01", "2026-10-09", "2026-10-15"] });
  expect(urls).toEqual(["/api/resurfaced"]);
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
