import { expect, test } from "bun:test";
import { type DailyNote, createCapture, isCaptureKey, submitCapture } from "./capture";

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

// The screen as App.tsx holds it: `text` is what is in the capture box. The fake setters behave
// like React's, so these tests read the same updates App.tsx applies.
function screen(typed: string) {
  const state = { text: typed, note: null as DailyNote | null, error: "" };
  const box = {
    setText: (update: (current: string) => string) => (state.text = update(state.text)),
    setNote: (note: DailyNote) => (state.note = note),
    setError: (error: string) => (state.error = error),
  };
  return { state, box };
}

const note = { date: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n" };
const saved = () => Promise.resolve(Response.json(note, { status: 201 }));

test("a failed save keeps the typed text in the capture box and shows the error", async () => {
  const { state, box } = screen("hi");
  await createCapture(box, fakeFetch(() => Promise.resolve(Response.json({ error: "Could not save: disk full" }, { status: 500 }))).fn)("hi");
  expect(state).toEqual({ text: "hi", note: null, error: "Could not save: disk full" });
});

test("a saved capture shows the server's note and clears the box and the error", async () => {
  const { state, box } = screen("hi");
  state.error = "Could not save: disk full";
  await createCapture(box, fakeFetch(saved).fn)("hi");
  expect(state).toEqual({ text: "", note, error: "" });
});

test("a saved capture keeps anything typed while it was saving", async () => {
  const { state, box } = screen("hi");
  const save = createCapture(box, fakeFetch(() => {
    state.text = "hi there";
    return saved();
  }).fn);
  await save("hi");
  expect(state.text).toBe("hi there");
});

test("pressing Enter again before the first save answers saves only once", async () => {
  const { box } = screen("hi");
  let answer!: (res: Response) => void;
  const f = fakeFetch(() => new Promise<Response>((resolve) => (answer = resolve)));
  const save = createCapture(box, f.fn);
  const first = save("hi");
  await save("hi");
  expect(f.calls).toHaveLength(1);
  answer(Response.json(note, { status: 201 }));
  await first;
  void save("next"); // once the save has answered, the next Enter saves again
  expect(f.calls).toHaveLength(2);
});
