import { expect, test } from "bun:test";
import { isCaptureKey, submitCapture, textAfterCapture } from "./capture";

const key = (key: string, target: object | null = { tagName: "BODY" }, mods = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: target as EventTarget,
  ...mods,
});

test("a bare n opens capture when no text field has focus", () => {
  expect(isCaptureKey(key("n"))).toBe(true);
  expect(isCaptureKey(key("n", null))).toBe(true);
});

test("n never opens capture while a text field has focus, with a modifier, or as another key", () => {
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) expect(isCaptureKey(key("n", { tagName }))).toBe(false);
  expect(isCaptureKey(key("n", { tagName: "DIV", isContentEditable: true }))).toBe(false);
  expect(isCaptureKey(key("n", undefined, { ctrlKey: true }))).toBe(false);
  expect(isCaptureKey(key("n", undefined, { metaKey: true }))).toBe(false);
  expect(isCaptureKey(key("n", undefined, { altKey: true }))).toBe(false);
  expect(isCaptureKey(key("N"))).toBe(false);
  expect(isCaptureKey(key("m"))).toBe(false);
});

const fakeFetch = (impl: () => Promise<Response>) => {
  const calls: unknown[] = [];
  const fn = ((...args: unknown[]) => {
    calls.push(args);
    return impl();
  }) as unknown as typeof fetch;
  return { fn, calls };
};

test("a blank capture is never sent", async () => {
  const f = fakeFetch(() => Promise.resolve(Response.json({})));
  expect(await submitCapture("  ", f.fn)).toEqual({ ok: false, error: "Nothing to save" });
  expect(f.calls).toHaveLength(0);
});

test("a saved capture returns the server's note", async () => {
  const note = { date: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n" };
  const f = fakeFetch(() => Promise.resolve(Response.json(note, { status: 201 })));
  expect(await submitCapture("hi", f.fn)).toEqual({ ok: true, note });
});

test("a failed save returns the server's error", async () => {
  const f = fakeFetch(() => Promise.resolve(Response.json({ error: "Could not save: disk full" }, { status: 500 })));
  expect(await submitCapture("hi", f.fn)).toEqual({ ok: false, error: "Could not save: disk full" });
});

test("an unreachable server returns an error", async () => {
  const f = fakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
  const result = await submitCapture("hi", f.fn);
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error).toStartWith("Could not reach the app");
});

test("a failed save keeps the typed text in the capture box", () => {
  expect(textAfterCapture({ ok: false, error: "Could not save: disk full" }, "hi", "hi")).toBe("hi");
});

test("a saved capture clears the box, but keeps anything typed while it was saving", () => {
  const ok = { ok: true as const, note: { date: "2026-11-05", text: "- 09:07 hi\n" } };
  expect(textAfterCapture(ok, "hi", "hi")).toBe("");
  expect(textAfterCapture(ok, "hi", "hi there")).toBe("hi there");
});
