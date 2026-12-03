import { expect, test } from "bun:test";
import { type NoteFile, createCapture, isCaptureKey, submitCapture } from "./capture";
import type { OpenView } from "./open";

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
  expect(await submitCapture("  ", undefined, f.fn)).toEqual({ ok: false, error: "Nothing to save" });
  expect(f.calls).toHaveLength(0);
});

test("a saved capture returns the server's note, with its backlinks and unreadable notes", async () => {
  const note = { note: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n", backlinks: [], unreadable: ["Locked"] };
  const f = fakeFetch(() => Promise.resolve(Response.json(note, { status: 201 })));
  expect(await submitCapture("hi", undefined, f.fn)).toEqual({ ok: true, note });
  expect(f.calls[0]).toEqual(["/api/captures", expect.objectContaining({ body: '{"text":"hi"}' })]);
});

test("a failed save returns the server's error", async () => {
  const f = fakeFetch(() => Promise.resolve(Response.json({ error: "Could not save: disk full" }, { status: 500 })));
  expect(await submitCapture("hi", undefined, f.fn)).toEqual({ ok: false, error: "Could not save: disk full" });
});

test("an unreachable server returns an error", async () => {
  const f = fakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
  const result = await submitCapture("hi", undefined, f.fn);
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error).toStartWith("Could not reach the app");
});

// The screen as App.tsx holds it: `text` is what is in the capture box. The fake setters behave
// like React's, so these tests read the same updates App.tsx applies.
function screen(typed: string) {
  const state = { text: typed, note: null as NoteFile | null, opened: null as OpenView | null, error: "" };
  const box = {
    setText: (update: (current: string) => string) => (state.text = update(state.text)),
    setToday: (update: (today: NoteFile | null) => NoteFile | null) => (state.note = update(state.note)),
    setOpened: (update: (opened: OpenView | null) => OpenView | null) => (state.opened = update(state.opened)),
    setError: (error: string) => (state.error = error),
  };
  return { state, box };
}

const note = { note: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n", backlinks: [], unreadable: [] };
const saved = () => Promise.resolve(Response.json(note, { status: 201 }));
/** Today's view after a save: the note and its text, never the answer's backlinks or unreadable notes. */
const file = { note: note.note, text: note.text };

test("a failed save keeps the typed text in the capture box and shows the error", async () => {
  const { state, box } = screen("hi");
  await createCapture(box, fakeFetch(() => Promise.resolve(Response.json({ error: "Could not save: disk full" }, { status: 500 }))).fn)("hi");
  expect(state).toEqual({ text: "hi", note: null, opened: null, error: "Could not save: disk full" });
});

test("a saved capture shows the server's note and clears the box and the error", async () => {
  const { state, box } = screen("hi");
  state.error = "Could not save: disk full";
  await createCapture(box, fakeFetch(saved).fn)("hi");
  expect(state).toEqual({ text: "", note: file, opened: null, error: "" });
});

test("a save without a target replaces today's note, even with another day's on screen", async () => {
  const { state, box } = screen("hi");
  state.note = { note: "2026-11-04", text: "# 2026-11-04\n\n" };
  await createCapture(box, fakeFetch(saved).fn)("hi");
  expect(state.note).toEqual(file);
});

const ideas = { note: "Ideas", text: "# Ideas\n\n- 2026-11-05 09:07 hi\n", backlinks: ["2026-11-02", "2026-11-01"], unreadable: ["Locked"] };
const opened = (id: string): OpenView => ({ ok: true, note: { note: id, text: `# ${id}\n\n`, backlinks: ["2026-11-01"], unreadable: [] } });

test("a save into the open note posts its id and shows the server's note and backlinks there", async () => {
  const { state, box } = screen("hi");
  const today = { note: "2026-11-05", text: "# 2026-11-05\n\n" };
  state.note = today;
  state.opened = opened("Ideas");
  const f = fakeFetch(() => Promise.resolve(Response.json(ideas, { status: 201 })));
  await createCapture(box, f.fn)("hi", "Ideas");
  expect(f.calls[0]).toEqual(["/api/captures", expect.objectContaining({ body: '{"text":"hi","note":"Ideas"}' })]);
  expect(state.opened).toEqual({ ok: true, note: ideas });
  expect(state.note).toBe(today);
  expect(state.text).toBe("");
});

test("a save whose answer has no backlinks keeps the open note's, and its unreadable notes with them", async () => {
  const { state, box } = screen("hi");
  const open = opened("Ideas");
  state.opened = open.ok ? { ok: true, note: { ...open.note, unreadable: ["Locked"] } } : open;
  const { backlinks: _, unreadable: __, ...unread } = ideas;
  await createCapture(box, fakeFetch(() => Promise.resolve(Response.json(unread, { status: 201 }))).fn)("hi", "Ideas");
  expect(state.opened).toEqual({ ok: true, note: { ...unread, backlinks: ["2026-11-01"], unreadable: ["Locked"] } });
});

test("a save into the open note leaves alone a different note opened while it was saving", async () => {
  const { state, box } = screen("hi");
  state.opened = opened("Ideas");
  await createCapture(box, fakeFetch(() => {
    state.opened = opened("Other");
    return Promise.resolve(Response.json(ideas, { status: 201 }));
  }).fn)("hi", "Ideas");
  expect(state.opened).toEqual(opened("Other"));
});

test("a save into today's note while it is open updates both views", async () => {
  const { state, box } = screen("hi");
  state.note = { note: "2026-11-05", text: "# 2026-11-05\n\n" };
  state.opened = opened("2026-11-05");
  await createCapture(box, fakeFetch(saved).fn)("hi", "2026-11-05");
  expect(state.note).toEqual(file);
  expect(state.opened).toEqual({ ok: true, note });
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
