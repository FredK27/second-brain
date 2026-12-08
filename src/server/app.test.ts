import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { createApp } from "./app";
import { countEvents, openDb, recordEvent } from "./db";
import { statsReport } from "../../scripts/stats";
import { ensureTitledNote, localDate } from "./notes";

let dir: string;
let notesDir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  notesDir = join(dir, "notes");
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

const capture = (app: ReturnType<typeof createApp>, text: unknown, note?: unknown) =>
  app.request("/api/captures", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, note }),
  });

test("health answers ok", async () => {
  const res = await createApp(db, notesDir).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

test("events are counted by type, with zeros for types not seen", async () => {
  const app = createApp(db, notesDir);
  expect(await (await app.request("/api/events/count")).json()).toEqual({ note_captured: 0, old_note_opened: 0 });
  recordEvent(db, "note_captured");
  recordEvent(db, "note_captured");
  expect(await (await app.request("/api/events/count")).json()).toEqual({ note_captured: 2, old_note_opened: 0 });
});

test("an app.db from before the note and day columns upgrades in place", () => {
  const path = join(dir, "old.db");
  const old = new Database(path, { create: true });
  old.exec("CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL)");
  old.exec("INSERT INTO events (type, at) VALUES ('note_captured', '2026-01-01T00:00:00.000Z')");
  old.close();
  const upgraded = openDb(path);
  try {
    recordEvent(upgraded, "note_captured", { note: "2026-01-02", day: "2026-01-02" });
    expect(countEvents(upgraded)).toEqual({ note_captured: 2, old_note_opened: 0 });
    expect(upgraded.query("SELECT day FROM events WHERE day IS NOT NULL").all()).toEqual([{ day: "2026-01-02" }]);
  } finally {
    upgraded.close();
  }
});

test("the capture habit counts captures into today's note and an open note alike, as stats does, and survives a restart", async () => {
  const app = createApp(db, notesDir);
  const habit = async (a = app) => (await (await a.request("/api/habit")).json()) as { today: number; streak: number };
  expect(await habit()).toEqual({ today: 0, streak: 0 });
  const ideas = ensureTitledNote(notesDir, "Ideas");
  expect((await capture(app, "one")).status).toBe(201);
  expect((await capture(app, "two", ideas!)).status).toBe(201);
  expect(await habit()).toEqual({ today: 2, streak: 1 });
  const todayRow = statsReport(db).split("\n").find((row) => row.startsWith(localDate(new Date())));
  expect(todayRow).toMatch(/^\S+\s+2\s/); // `captured` for today in `bun run stats`

  db.close();
  db = openDb(join(dir, "app.db"));
  expect(await habit(createApp(db, notesDir))).toEqual({ today: 2, streak: 1 });
});

test("a capture is saved to today's note within a second and records one event for today", async () => {
  const app = createApp(db, notesDir);
  const started = performance.now();
  const res = await capture(app, "hello");
  expect(performance.now() - started).toBeLessThan(1000);
  expect(res.status).toBe(201);
  const today = localDate(new Date());
  const { backlinks, unreadable, ...note } = (await res.json()) as { note: string; text: string; backlinks: string[]; unreadable: string[] };
  expect(note.note).toBe(today);
  expect(note.text).toContain(" hello\n");
  expect(backlinks).toEqual([]);
  expect(unreadable).toEqual([]);
  expect(await (await app.request("/api/today")).json()).toEqual({ ...note, unreadable: [] });
  expect(countEvents(db)).toEqual({ note_captured: 1, old_note_opened: 0 });
  expect(db.query("SELECT note, day FROM events").all()).toEqual([{ note: today, day: today }]);
});

test("a capture into an open note appends to its file, records one event, and its link shows in the target's backlinks", async () => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, "Ideas.md"), "# Ideas\n\n");
  const app = createApp(db, notesDir);
  const res = await capture(app, "see [[Bob]]", "ideas");
  expect(res.status).toBe(201);
  const saved = (await res.json()) as { note: string; text: string; backlinks: string[] };
  expect(saved.note).toBe("Ideas");
  expect(saved.backlinks).toEqual([]);
  const today = localDate(new Date());
  expect(saved.text).toMatch(new RegExp(`^# Ideas\\n\\n- ${today} \\d\\d:\\d\\d see \\[\\[Bob\\]\\]\\n$`));
  expect(readFileSync(join(notesDir, "Ideas.md"), "utf8")).toBe(saved.text);
  expect(readdirSync(notesDir)).toEqual(["Ideas.md"]); // today's note is not touched
  expect(db.query("SELECT type, note, day FROM events").all()).toEqual([{ type: "note_captured", note: "Ideas", day: today }]);

  await app.request("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Bob" }),
  });
  const bob = (await (await app.request("/api/notes/Bob")).json()) as { backlinks: string[] };
  expect(bob.backlinks).toContain("Ideas");
});

test("a capture answers the note's backlinks as they are on disk, never the note itself", async () => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, "Ideas.md"), "# Ideas\n\n");
  writeFileSync(join(notesDir, "Other.md"), "# Other\n\n- see [[Ideas]]\n");
  const res = await capture(createApp(db, notesDir), "see [[Ideas]]", "Ideas");
  expect(((await res.json()) as { backlinks: string[] }).backlinks).toEqual(["Other"]);
});

// chmod can't make a file or folder unreadable on Windows, and root reads it anyway.
const chmodWorks = process.platform !== "win32" && process.getuid?.() !== 0;

test.skipIf(!chmodWorks)("a capture whose backlinks can't be read is still saved once and answered as saved", async () => {
  mkdirSync(notesDir, { recursive: true });
  const id = localDate(new Date());
  writeFileSync(join(notesDir, `${id}.md`), `# ${id}\n\n`);
  chmodSync(notesDir, 0o300); // known paths still write and read; the folder can't be listed
  try {
    const res = await capture(createApp(db, notesDir), "hi");
    expect(res.status).toBe(201);
    const saved = (await res.json()) as { text: string; backlinks?: string[]; unreadable?: string[] };
    expect(saved.backlinks).toBeUndefined();
    expect(saved.unreadable).toBeUndefined();
    const today = readFileSync(join(notesDir, `${id}.md`), "utf8");
    expect(today).toBe(saved.text);
    expect(today.match(/ hi\n/g)).toHaveLength(1);
    expect(countEvents(db)).toEqual({ note_captured: 1, old_note_opened: 0 });
  } finally {
    chmodSync(notesDir, 0o755);
  }
});

test.skipIf(!chmodWorks)("one note file that can't be read leaves search, opening and capturing answering from the others, naming it", async () => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, "2026-11-01.md"), "# 2026-11-01\n\n- 08:00 cat, see [[Target]]\n");
  writeFileSync(join(notesDir, "Target.md"), "# Target\n\n- cat\n");
  const locked = join(notesDir, "Locked.md");
  writeFileSync(locked, "# Locked\n\n- cat [[Target]]\n");
  chmodSync(locked, 0o000);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const app = createApp(db, notesDir);
    const hits = [
      { note: "2026-11-01", lines: ["- 08:00 cat, see [[Target]]"] },
      { note: "Target", lines: ["- cat"] },
    ];
    expect(await search(app, "cat")).toEqual({ status: 200, body: page(hits, 2, false, ["Locked"]) });
    const res = await app.request("/api/notes/Target");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      note: "Target",
      text: "# Target\n\n- cat\n",
      backlinks: ["2026-11-01"],
      unreadable: ["Locked"],
    });
    const captured = await capture(app, "more", "Target");
    expect(captured.status).toBe(201);
    expect(await captured.json()).toMatchObject({ backlinks: ["2026-11-01"], unreadable: ["Locked"] });
    // Opening the unreadable note itself fails, naming the note and never a path on disk.
    const opened = await app.request("/api/notes/Locked");
    expect(opened.status).toBe(500);
    expect(await opened.json()).toEqual({ error: "Could not open “Locked”: it could not be read." });
    // Capturing into it is a failure, not a missing note: 500, naming only the note.
    const into = await capture(app, "more", "Locked");
    expect(into.status).toBe(500);
    expect(await into.json()).toEqual({ error: "Could not save: “Locked” could not be read" });
    // The home screen's old notes skip it too, naming the note and never a path; the log has the file.
    logged.mockClear();
    const old = await app.request("/api/resurfaced");
    expect(old.status).toBe(200);
    const oldBody = (await old.json()) as { notes: string[]; unreadable: string[] };
    expect(oldBody.unreadable).toEqual(["Locked"]);
    expect(JSON.stringify(oldBody)).not.toContain(notesDir);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("Locked.md"), expect.objectContaining({ code: "EACCES" }));
  } finally {
    logged.mockRestore();
    chmodSync(locked, 0o644);
  }
});

test.skipIf(!chmodWorks)("today's note that can't be read still loads the home screen, named, and a capture into it fails without writing", async () => {
  mkdirSync(notesDir, { recursive: true });
  const id = localDate(new Date());
  const path = join(notesDir, `${id}.md`);
  writeFileSync(path, `# ${id}\n\n- 08:00 kept\n`);
  chmodSync(path, 0o000);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const app = createApp(db, notesDir);
    const today = await app.request("/api/today");
    expect(today.status).toBe(200);
    expect(await today.json()).toEqual({ note: id, text: "", unreadable: [id] });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(`${id}.md`), expect.objectContaining({ code: "EACCES" }));

    const res = await capture(app, "lost?");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: `Could not save: “${id}” could not be read` });
    expect(JSON.stringify(body)).not.toContain(notesDir);
    expect(JSON.stringify(body)).not.toContain(".md");
    expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
  } finally {
    logged.mockRestore();
    chmodSync(path, 0o644);
  }
  expect(readdirSync(notesDir)).toEqual([`${id}.md`]);
  expect(readFileSync(path, "utf8")).toBe(`# ${id}\n\n- 08:00 kept\n`);
});

test.skipIf(!chmodWorks)("a notes folder that can't be listed still fails search", async () => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, "2026-11-01.md"), "# 2026-11-01\n\n- 08:00 cat\n");
  chmodSync(notesDir, 0o300);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const { status, body } = await search(createApp(db, notesDir), "cat");
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Could not search: the notes could not be read." });
    expect(JSON.stringify(body)).not.toContain(notesDir);
  } finally {
    logged.mockRestore();
    chmodSync(notesDir, 0o755);
  }
});

test.skipIf(!chmodWorks)("a notes folder that can't be listed fails the old notes without a path", async () => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, "2026-11-01.md"), "# 2026-11-01\n\n- 08:00 cat\n");
  chmodSync(notesDir, 0o300);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await createApp(db, notesDir).request("/api/resurfaced");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "Could not load old notes: the notes could not be read." });
    expect(JSON.stringify(body)).not.toContain(notesDir);
    expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
  } finally {
    logged.mockRestore();
    chmodSync(notesDir, 0o755);
  }
});

test.skipIf(!chmodWorks)("a capture into today's note that can be read but not written fails without a path and writes nothing", async () => {
  mkdirSync(notesDir, { recursive: true });
  const id = localDate(new Date());
  const path = join(notesDir, `${id}.md`);
  writeFileSync(path, `# ${id}\n\n- 08:00 kept\n`);
  chmodSync(path, 0o444);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await capture(createApp(db, notesDir), "lost?");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "Could not save: the note could not be written." });
    expect(JSON.stringify(body)).not.toContain(notesDir);
    expect(JSON.stringify(body)).not.toContain(".md");
    expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
  } finally {
    logged.mockRestore();
    chmodSync(path, 0o644);
  }
  expect(readdirSync(notesDir)).toEqual([`${id}.md`]);
  expect(readFileSync(path, "utf8")).toBe(`# ${id}\n\n- 08:00 kept\n`);
});

test("a note that can't be created fails without a path, logging the error", async () => {
  writeFileSync(notesDir, "not a folder"); // the notes folder can't be listed or created
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await createApp(db, notesDir).request("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "T" }),
    });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "Could not create “T”: the notes could not be read or written." });
    expect(JSON.stringify(body)).not.toContain(notesDir);
    expect(logged).toHaveBeenCalledWith("create failed:", expect.objectContaining({ message: expect.stringContaining(notesDir) }));
  } finally {
    logged.mockRestore();
  }
  expect(readFileSync(notesDir, "utf8")).toBe("not a folder");
});

test("a capture into a note that does not exist answers 404 naming it: no file, no event, no error logged", async () => {
  const app = createApp(db, notesDir);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  let res;
  try {
    res = await capture(app, "lost?", "Gone");
    expect(logged).not.toHaveBeenCalled();
  } finally {
    logged.mockRestore();
  }
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Could not save: No note named “Gone”" });
  expect(() => readdirSync(notesDir)).toThrow();
  expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
  expect((await capture(app, "hi", 42)).status).toBe(400);
});

test("a blank capture is refused: no file, no event", async () => {
  const app = createApp(db, notesDir);
  for (const text of ["", "   \n "]) {
    const res = await capture(app, text);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBeTruthy();
  }
  expect((await capture(app, 42)).status).toBe(400);
  expect(() => readdirSync(notesDir)).toThrow();
  expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
});

test("a save that fails answers with an error and records no event", async () => {
  writeFileSync(notesDir, "not a folder"); // the notes folder can't be created
  const res = await capture(createApp(db, notesDir), "lost?");
  expect(res.status).toBe(500);
  const body = await res.json();
  expect(body).toEqual({ error: "Could not save: the note could not be written." });
  expect(JSON.stringify(body)).not.toContain(notesDir);
  expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
});

test("after a restart, today's note and its file still hold every capture", async () => {
  await capture(createApp(db, notesDir), "first");
  await capture(createApp(db, notesDir), "second");
  db.close();
  db = openDb(join(dir, "app.db"));

  const { text } = (await (await createApp(db, notesDir).request("/api/today")).json()) as { text: string };
  expect(text).toMatch(/- \d\d:\d\d first\n- \d\d:\d\d second\n$/);
  expect(readFileSync(join(notesDir, `${localDate(new Date())}.md`), "utf8")).toBe(text);
  expect(countEvents(db)).toEqual({ note_captured: 2, old_note_opened: 0 });
});

test("a capture still succeeds when recording its event fails", async () => {
  db.exec("DROP TABLE events");
  const res = await capture(createApp(db, notesDir), "kept");
  expect(res.status).toBe(201);
  expect(readFileSync(join(notesDir, `${localDate(new Date())}.md`), "utf8")).toContain(" kept\n");
});

const search = async (app: ReturnType<typeof createApp>, query?: string, before?: string) => {
  const q = query === undefined ? "" : `?q=${encodeURIComponent(query)}`;
  const res = await app.request(`/api/search${q}${before === undefined ? "" : `&before=${encodeURIComponent(before)}`}`);
  return { status: res.status, body: await res.json() };
};
const page = (hits: unknown[], total = hits.length, more = false, unreadable: string[] = []) => ({ total, hits, more, next: null, unreadable });

test("a note edited while the app was stopped is found by its new text after it starts", async () => {
  mkdirSync(notesDir, { recursive: true });
  const path = join(notesDir, "2026-11-01.md");
  writeFileSync(path, "# 2026-11-01\n\n- 08:00 apples\n");
  expect((await search(createApp(db, notesDir), "apples")).body).toEqual(page([{ note: "2026-11-01", lines: ["- 08:00 apples"] }]));

  writeFileSync(path, "# 2026-11-01\n\n- 08:00 pears\n"); // a text editor, while the app is stopped
  const restarted = createApp(db, notesDir);
  expect((await search(restarted, "pears")).body).toEqual(page([{ note: "2026-11-01", lines: ["- 08:00 pears"] }]));
  expect((await search(restarted, "apples")).body).toEqual(page([]));
});

test("a search that matches nothing, or has no word, answers 200 with no results", async () => {
  const app = createApp(db, notesDir);
  await capture(app, "hello world");
  expect(await search(app, "zzz")).toEqual({ status: 200, body: page([]) });
  expect(await search(app)).toEqual({ status: 200, body: page([]) });
});

test("a captured thought is found by search", async () => {
  const app = createApp(db, notesDir);
  await capture(app, "hello world");
  const { status, body } = await search(app, "world");
  expect(status).toBe(200);
  expect(body).toEqual(page([{ note: localDate(new Date()), lines: [expect.stringMatching(/^- \d\d:\d\d hello world$/)] }]));
});

test("a search's `before`, the previous page's `next`, asks for the page after it; an empty `before` is the first page", async () => {
  mkdirSync(notesDir, { recursive: true });
  for (let i = 10; i < 32; i++) writeFileSync(join(notesDir, `2026-10-${i}.md`), `# 2026-10-${i}\n\n- 08:00 tea\n`);
  const app = createApp(db, notesDir);
  const first = (await search(app, "tea")).body;
  expect([first.total, first.hits.length, first.more, first.hits[0].note]).toEqual([22, 20, true, "2026-10-31"]);
  expect(first.next).toBe("2026-10-12/2026-10-12");
  expect((await search(app, "tea", "")).body).toEqual(first);
  const next = await search(app, "tea", first.next);
  expect(next).toEqual({ status: 200, body: page([{ note: "2026-10-11", lines: ["- 08:00 tea"] }, { note: "2026-10-10", lines: ["- 08:00 tea"] }], 22) });
});

/** Writes a daily note dated `daysAgo` local days before today, and returns its id. */
const writeDaily = (daysAgo: number, text: string) => {
  const now = new Date();
  const id = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo));
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, `${id}.md`), `# ${id}\n\n${text}\n`);
  return id;
};
const openedToday = () => countEvents(db, { day: localDate(new Date()) }).old_note_opened;

test("opening a note older than 7 days shows it and counts once that day", async () => {
  const app = createApp(db, notesDir);
  const id = writeDaily(8, "- 09:00 old thought");
  const res = await app.request(`/api/notes/${id}`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ note: id, text: `# ${id}\n\n- 09:00 old thought\n`, backlinks: [], unreadable: [] });
  expect(openedToday()).toBe(1);
  expect((await app.request(`/api/notes/${id}`)).status).toBe(200);
  expect(openedToday()).toBe(1);
  expect(db.query("SELECT note FROM events").all()).toEqual([{ note: id }]);
});

test("opening a note 7 days old or newer counts nothing", async () => {
  const app = createApp(db, notesDir);
  for (const daysAgo of [7, 0]) {
    expect((await app.request(`/api/notes/${writeDaily(daysAgo, "- 09:00 recent")}`)).status).toBe(200);
  }
  expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
});

/** Writes the titled note `title` with a Created line `daysAgo` local days before today (none when null). */
const writeTitled = (title: string, daysAgo: number | null) => {
  const now = new Date();
  const created = daysAgo === null ? "" : `Created ${localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo))}\n\n`;
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, `${title}.md`), `# ${title}\n\n${created}- 2026-01-01 09:00 a thought\n`);
  return encodeURIComponent(title);
};

test("opening a titled note created more than 7 days ago counts once that day; a newer or undated one never", async () => {
  const app = createApp(db, notesDir);
  for (const id of [writeTitled("Recent", 7), writeTitled("Undated", null)]) {
    expect((await app.request(`/api/notes/${id}`)).status).toBe(200);
  }
  expect(openedToday()).toBe(0);
  const id = writeTitled("Plans", 8);
  expect((await app.request(`/api/notes/${id}`)).status).toBe(200);
  expect(openedToday()).toBe(1);
  expect((await app.request(`/api/notes/${id}`)).status).toBe(200);
  expect(openedToday()).toBe(1);
  expect(db.query("SELECT note FROM events").all()).toEqual([{ note: "Plans" }]);
});

test("an unknown note, or a name outside the notes folder, is 404 and counts nothing", async () => {
  const app = createApp(db, notesDir);
  writeDaily(8, "- 09:00 old thought");
  writeFileSync(join(dir, "secret.md"), "outside the notes folder");
  for (const path of ["/api/notes/2001-01-01", "/api/notes/..%2Fsecret", "/api/notes/a%2Fb"]) {
    const res = await app.request(path);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toStartWith("No note named");
  }
  expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
});

test("an old note still opens when recording its event fails", async () => {
  const id = writeDaily(8, "- 09:00 kept");
  db.exec("DROP TABLE events");
  const res = await createApp(db, notesDir).request(`/api/notes/${id}`);
  expect(res.status).toBe(200);
  expect(((await res.json()) as { text: string }).text).toContain("- 09:00 kept");
});

test("the home screen's old notes are 3 notes older than 7 days, and seeing them counts nothing", async () => {
  const app = createApp(db, notesDir);
  const old = [8, 10, 15, 20].map((daysAgo) => writeDaily(daysAgo, "- 09:00 old thought"));
  writeDaily(7, "- 09:00 recent");
  const res = await app.request("/api/resurfaced");
  expect(res.status).toBe(200);
  const { notes: picked, unreadable } = (await res.json()) as { notes: string[]; unreadable: string[] };
  expect(unreadable).toEqual([]);
  expect(picked).toHaveLength(3);
  for (const id of picked) expect(old).toContain(id);
  expect(countEvents(db)).toEqual({ note_captured: 0, old_note_opened: 0 });
});

test("Phase 3 gate: opening a resurfaced note moves today's old_opened", async () => {
  const app = createApp(db, notesDir);
  for (const daysAgo of [8, 10, 15, 20]) writeDaily(daysAgo, "- 09:00 old thought");
  const {
    notes: [first],
  } = (await (await app.request("/api/resurfaced")).json()) as { notes: string[] };
  expect((await app.request(`/api/notes/${first}`)).status).toBe(200);
  expect(openedToday()).toBe(1);
});

const follow = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("following a link with no title, or a blank one, is refused and creates nothing", async () => {
  const app = createApp(db, notesDir);
  const bad = await follow(app, { text: "Some Title" });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: "Expected { title: string }" });
  const blank = await follow(app, { title: "  " });
  expect(blank.status).toBe(400);
  expect(((await blank.json()) as { error: string }).error).toStartWith("Not a note title");
  expect(readdirSync(dir)).not.toContain("notes");
});

test("a captured link opens its note, which lists today's note under its backlinks", async () => {
  const app = createApp(db, notesDir);
  expect((await capture(app, "read [[Some Title]]")).status).toBe(201);
  expect(await (await follow(app, { title: "Some Title" })).json()).toEqual({ note: "Some Title" });
  const text = `# Some Title\n\nCreated ${localDate(new Date())}\n\n`;
  expect(readFileSync(join(notesDir, "Some Title.md"), "utf8")).toBe(text);
  const res = await app.request("/api/notes/Some%20Title");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ note: "Some Title", text, backlinks: [localDate(new Date())], unreadable: [] });
  expect(openedToday()).toBe(0); // created today, so not old
});
