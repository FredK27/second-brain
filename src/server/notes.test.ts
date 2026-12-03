import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendCapture,
  backlinks,
  createdDate,
  ensureTitledNote,
  isOld,
  listNotes,
  localDate,
  noteIdForTitle,
  readNote,
  readToday,
  resurface,
  searchNotes,
} from "./notes";

let notesDir: string;
let root: string;
// Local time, never an ISO string, so the tests pass in any time zone.
const now = new Date(2026, 10, 5, 9, 7);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "notes-test-"));
  notesDir = join(root, "notes");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("the first capture creates today's note, named and stamped with the local date and time", () => {
  expect(appendCapture(notesDir, "  first thought ", now)).toEqual({
    note: "2026-11-05",
    text: "# 2026-11-05\n\n- 09:07 first thought\n",
  });
  expect(readFileSync(join(notesDir, "2026-11-05.md"), "utf8")).toBe("# 2026-11-05\n\n- 09:07 first thought\n");
});

test("a second capture appends and keeps the first", () => {
  appendCapture(notesDir, "one", now);
  appendCapture(notesDir, "two", new Date(2026, 10, 5, 13, 45));
  expect(readToday(notesDir, now).text).toBe("# 2026-11-05\n\n- 09:07 one\n- 13:45 two\n");
});

test("a blank capture saves nothing", () => {
  expect(appendCapture(notesDir, " \n\t ", now)).toBeNull();
  expect(existsSync(join(notesDir, "2026-11-05.md"))).toBe(false);
});

test("a capture is one line: newlines become spaces", () => {
  appendCapture(notesDir, "a\r\nb\nc", now);
  expect(readToday(notesDir, now).text).toEndWith("- 09:07 a b c\n");
});

const writeNote = (name: string, text: string) => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, name), text);
};

test("a capture into a note appends to that note, found in any letter case, and answers it as spelled on disk", () => {
  writeNote("Ideas.md", "# Ideas\n\n");
  const text = "# Ideas\n\n- 2026-11-05 09:07 see [[Bob]]\n";
  expect(appendCapture(notesDir, " see [[Bob]] ", now, "ideas")).toEqual({ note: "Ideas", text });
  expect(readFileSync(join(notesDir, "Ideas.md"), "utf8")).toBe(text);
  expect(readdirSync(notesDir)).toEqual(["Ideas.md"]); // today's note is not touched
});

test("a capture into an older daily note carries its local date; one into today's daily note does not", () => {
  // bun test runs in UTC, so set a zone where 23:30 local is already the next day in UTC; build the
  // date after setting it.
  // Restore the resolved zone: deleting TZ would leave New York in place for later tests.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  try {
    const late = new Date(2026, 10, 5, 23, 30);
    writeNote("2026-11-01.md", "# 2026-11-01\n\n");
    writeNote("2026-11-05.md", "# 2026-11-05\n\n");
    appendCapture(notesDir, "later", late, "2026-11-01");
    appendCapture(notesDir, "now", late, "2026-11-05");
    expect(readFileSync(join(notesDir, "2026-11-01.md"), "utf8")).toBe("# 2026-11-01\n\n- 2026-11-05 23:30 later\n");
    expect(readFileSync(join(notesDir, "2026-11-05.md"), "utf8")).toBe("# 2026-11-05\n\n- 23:30 now\n");
  } finally {
    process.env.TZ = zone;
  }
});

test("a capture into a note that doesn't end with a newline starts on its own line, keeping the text", () => {
  writeNote("Ideas.md", "# Ideas\n\n- typed by hand");
  expect(appendCapture(notesDir, "next", now, "Ideas")?.text).toBe("# Ideas\n\n- typed by hand\n- 2026-11-05 09:07 next\n");
  expect(readFileSync(join(notesDir, "Ideas.md"), "utf8")).toBe("# Ideas\n\n- typed by hand\n- 2026-11-05 09:07 next\n");
});

test("a note that links to itself is not its own backlink", () => {
  writeNote("Ideas.md", "# Ideas\n\n- see [[ideas]]\n");
  writeNote("Other.md", "# Other\n\n- see [[Ideas]]\n");
  expect(backlinks(notesDir, "Ideas")).toEqual({ backlinks: ["Other"], unreadable: [] });
});

test("a capture into a note that does not exist throws and creates nothing", () => {
  expect(() => appendCapture(notesDir, "lost?", now, "Gone")).toThrow("No note named “Gone”");
  expect(existsSync(notesDir)).toBe(false);
  writeNote("Ideas.md", "# Ideas\n\n");
  writeFileSync(join(root, "Outside.md"), "# Outside\n\n"); // beside the notes folder, not in it
  expect(() => appendCapture(notesDir, "lost?", now, "../Outside")).toThrow();
  expect(readFileSync(join(root, "Outside.md"), "utf8")).toBe("# Outside\n\n");
  expect(readdirSync(notesDir)).toEqual(["Ideas.md"]);
});

test("a blank capture into a note saves nothing", () => {
  writeNote("Ideas.md", "# Ideas\n\n");
  expect(appendCapture(notesDir, " \n ", now, "Ideas")).toBeNull();
  expect(readFileSync(join(notesDir, "Ideas.md"), "utf8")).toBe("# Ideas\n\n");
});

test("today's note reads as just its heading before any capture, without creating it", () => {
  expect(readToday(notesDir, now)).toEqual({ note: "2026-11-05", text: "# 2026-11-05\n\n", unreadable: [] });
  expect(existsSync(notesDir)).toBe(false);
});

test("search finds every note containing the word, with its matching lines, ignoring case, newest first", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 fed the Cat\n- 08:05 coffee\n");
  writeNote("2026-11-03.md", "# 2026-11-03\r\n\r\n- 10:00 no match here\r\n");
  writeNote("2026-11-04.md", "# 2026-11-04\n\n- 09:00 category theory\n- 09:30 CAT nap\n");
  writeNote("cat.txt", "cat cat cat");
  expect(searchNotes(notesDir, " cat ")).toEqual({
    total: 2,
    hits: [
      { note: "2026-11-04", lines: ["- 09:00 category theory", "- 09:30 CAT nap"] },
      { note: "2026-11-01", lines: ["- 08:00 fed the Cat"] },
    ],
    more: false,
    next: null,
    unreadable: [],
  });
});

test("a word in no note finds nothing, and so does an empty query", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 coffee\n");
  const none = { total: 0, hits: [], more: false, next: null, unreadable: [] };
  expect(searchNotes(notesDir, "zebra")).toEqual(none);
  expect(searchNotes(notesDir, "")).toEqual(none);
  expect(searchNotes(notesDir, "  \t ")).toEqual(none);
});

test("search with no notes folder finds nothing and does not create it", () => {
  expect(searchNotes(notesDir, "cat")).toEqual({ total: 0, hits: [], more: false, next: null, unreadable: [] });
  expect(existsSync(notesDir)).toBe(false);
});

test("a day with no file is not a note: its bare heading is never found", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 coffee\n");
  // The real today, as searchNotes has no clock: a search that read today's note would find its heading.
  const today = localDate(new Date());
  expect(readToday(notesDir).text).toContain(today);
  expect(searchNotes(notesDir, today).total).toBe(0);
});

/** Writes a daily note for each day of November–December 2026 from `first`, `count` days, containing `text`. */
const writeDays = (first: number, count: number, text: string) => {
  const ids: string[] = [];
  for (let d = first; d < first + count; d++) {
    const id = localDate(new Date(2026, 10, d));
    writeNote(`${id}.md`, `# ${id}\n\n- 09:00 ${text}\n`);
    ids.push(id);
  }
  return ids;
};

test("search and backlinks are newest first by created date, whether a note is daily or titled", () => {
  writeNote("2026-12-03.md", "# 2026-12-03\n\n- 09:00 ai, see [[Target]]\n");
  writeNote("AI.md", "# AI\n\nCreated 2026-09-01\n\n- ai [[Target]]\n");
  writeNote("zeta.md", "# zeta\n\nCreated 2026-01-01\n\n- ai [[Target]]\n");
  expect(searchNotes(notesDir, "ai").hits.map((h) => h.note)).toEqual(["2026-12-03", "AI", "zeta"]);
  expect(backlinks(notesDir, "Target").backlinks).toEqual(["2026-12-03", "AI", "zeta"]);
});

test("search answers 20 hits a page with the total; `next` asks for the page after it, and a capture between pages shifts nothing", () => {
  const matching = writeDays(1, 45, "cat nap").reverse();
  writeDays(46, 5, "dog walk");
  // Pets shares its date with the 20th daily note from the newest, and sorts above it (same date,
  // then id Z to A), so the first page ends on Pets and the second starts on its same-date daily note.
  const pairDate = matching[19]!;
  writeNote("Pets.md", `# Pets\n\nCreated ${pairDate}\n\n- the cat\n`);
  writeNote("Undated.md", "# Undated\n\n- a cat\n"); // no created date: after every dated note
  const newestFirst = [...matching.slice(0, 19), "Pets", ...matching.slice(19), "Undated"];

  const pages = [searchNotes(notesDir, "cat")];
  expect(pages[0]!.next).toBe(`${pairDate}/Pets`);
  // A capture into a new, newer daily note between pages: it belongs before page one, so it never shows.
  expect(appendCapture(notesDir, "the cat again", new Date(2026, 11, 25, 9))?.note).toBe("2026-12-25");
  while (pages.at(-1)!.more) pages.push(searchNotes(notesDir, "cat", pages.at(-1)!.next!));
  expect(pages.map((p) => [p.hits.length, p.total, p.more, p.next])).toEqual([
    [20, 47, true, `${pairDate}/Pets`],
    [20, 48, true, pages[1]!.next],
    [7, 48, false, null],
  ]);
  expect(pages[1]!.next).toBe(`${matching[38]}/${matching[38]}`);
  expect(pages.flatMap((p) => p.hits.map((h) => h.note))).toEqual(newestFirst);
});

test("search over 1,000 notes finds exactly the notes with the word, and one page of a broad word, within half a second", () => {
  mkdirSync(notesDir, { recursive: true });
  const expected = [];
  for (let i = 0; i < 1000; i++) {
    const name = `note-${String(i).padStart(4, "0")}`;
    const lines = Array.from({ length: 20 }, (_, n) => `- 09:${String(n).padStart(2, "0")} an ordinary thought, line ${n}`);
    if (i % 200 === 7) {
      lines[5] = "- 09:05 the word is marmalade";
      expected.unshift({ note: name, lines: [lines[5]] });
    }
    if (i < 858) lines[9] = "- 09:09 more coffee";
    writeFileSync(join(notesDir, `${name}.md`), `# ${name}\n\n${lines.join("\n")}\n`);
  }
  let start = performance.now();
  const narrow = searchNotes(notesDir, "marmalade");
  let ms = performance.now() - start;
  expect(narrow).toEqual({ total: 5, hits: expected, more: false, next: null, unreadable: [] });
  expect(ms).toBeLessThan(500);

  start = performance.now();
  const broad = searchNotes(notesDir, "coffee");
  ms = performance.now() - start;
  expect(broad.total).toBe(858);
  expect(broad.hits).toHaveLength(20);
  expect(broad.hits[0]!.note).toBe("note-0857");
  expect(broad.more).toBe(true);
  expect(ms).toBeLessThan(500);
});

test("a note is read by its id; a missing name, or one outside the notes folder, is no note", () => {
  writeNote("2026-11-04.md", "# 2026-11-04\n\n- 09:30 cat nap\n");
  writeFileSync(join(root, "app.md"), "outside");
  expect(readNote(notesDir, "2026-11-04")).toEqual({ note: "2026-11-04", text: "# 2026-11-04\n\n- 09:30 cat nap\n" });
  for (const id of ["2026-11-03", "../app", "..\\app", "a/b", join(root, "app"), "", "..", "x\0y"]) {
    expect(readNote(notesDir, id)).toBeNull();
  }
  expect(readdirSync(notesDir)).toEqual(["2026-11-04.md"]);
});

test("a title names its note: trimmed, with characters invalid in file names replaced by -", () => {
  expect(noteIdForTitle("Some Title")).toBe("Some Title");
  expect(noteIdForTitle("  a/b:c?  ")).toBe("a-b-c-");
  expect(noteIdForTitle('<>"\\|*\u0001')).toBe("-------");
  expect(noteIdForTitle("../x")).toBe("..-x");
  expect(noteIdForTitle("   ")).toBeNull();
});

test("following a link creates the titled note with its heading and created date, and never overwrites it", () => {
  expect(ensureTitledNote(notesDir, " Some Title ", now)).toBe("Some Title");
  const path = join(notesDir, "Some Title.md");
  expect(readFileSync(path, "utf8")).toBe("# Some Title\n\nCreated 2026-11-05\n\n");
  writeFileSync(path, "# Some Title\n\nedited by hand\n");
  expect(ensureTitledNote(notesDir, "Some Title")).toBe("Some Title");
  expect(readFileSync(path, "utf8")).toBe("# Some Title\n\nedited by hand\n");
});

test("a titled note records the local date it was created, not the UTC one", () => {
  // At 23:30 in New York it is already the next day in UTC. Build the date after setting the zone.
  // Restore the resolved zone: deleting TZ would leave New York in place for later tests.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  try {
    expect(ensureTitledNote(notesDir, "Late", new Date(2026, 11, 1, 23, 30))).toBe("Late");
    expect(readFileSync(join(notesDir, "Late.md"), "utf8")).toBe("# Late\n\nCreated 2026-12-01\n\n");
  } finally {
    process.env.TZ = zone;
  }
});

test("a link to a date finds that daily note; a link can't reach outside the notes folder", () => {
  writeNote("2026-11-04.md", "# 2026-11-04\n\n- 09:30 cat nap\n");
  expect(ensureTitledNote(notesDir, "2026-11-04")).toBe("2026-11-04");
  expect(readFileSync(join(notesDir, "2026-11-04.md"), "utf8")).toBe("# 2026-11-04\n\n- 09:30 cat nap\n");
  expect(ensureTitledNote(notesDir, "../x")).toBe("..-x");
  expect(ensureTitledNote(notesDir, "  ")).toBeNull();
  expect(readdirSync(root)).toEqual(["notes"]);
  expect(readdirSync(notesDir).sort()).toEqual(["..-x.md", "2026-11-04.md"]);
});

test("backlinks are every note linking to the note, newest first, with an undated titled note last", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 see [[Some Title]]\n");
  writeNote("2026-11-04.md", "# 2026-11-04\n\n- 09:00 [[Other]]\n");
  writeNote("2026-11-05.md", "# 2026-11-05\n\n- 09:07 read [[ Some Title ]] and [[a/b]]\n");
  writeNote("Plans.md", "# Plans\n\n[[Some Title]]\n");
  expect(backlinks(notesDir, "Some Title")).toEqual({ backlinks: ["2026-11-05", "2026-11-01", "Plans"], unreadable: [] });
  expect(backlinks(notesDir, "a-b")).toEqual({ backlinks: ["2026-11-05"], unreadable: [] });
  expect(backlinks(notesDir, "Nobody")).toEqual({ backlinks: [], unreadable: [] });
});

test("a note is named ignoring letter case: one file, one id, and backlinks from every spelling", () => {
  writeNote("2026-11-20.md", "# 2026-11-20\n\n- 09:00 met [[Bob Smith]]\n");
  writeNote("2026-11-21.md", "# 2026-11-21\n\n- 09:00 called [[bob smith]]\n");
  expect(ensureTitledNote(notesDir, "Bob Smith")).toBe("Bob Smith");
  expect(ensureTitledNote(notesDir, "bob smith")).toBe("Bob Smith");
  expect(readdirSync(notesDir).sort()).toEqual(["2026-11-20.md", "2026-11-21.md", "Bob Smith.md"]);
  expect(readNote(notesDir, "BOB SMITH")?.note).toBe("Bob Smith");
  expect(backlinks(notesDir, "Bob Smith")).toEqual({ backlinks: ["2026-11-21", "2026-11-20"], unreadable: [] });
});

test("with no notes folder nothing links anywhere", () => {
  expect(backlinks(notesDir, "Some Title")).toEqual({ backlinks: [], unreadable: [] });
  expect(existsSync(notesDir)).toBe(false);
});

// chmod can't make a file unreadable on Windows, and root reads it anyway.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a note file that can't be read is skipped and logged: search, backlinks and resurfacing still answer from every other note",
  () => {
    writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 fed the cat, see [[Some Title]]\n");
    writeNote("Other.md", "# Other\n\n- cat nap\n");
    writeNote("Locked.md", "# Locked\n\n- cat [[Some Title]]\n");
    const locked = join(notesDir, "Locked.md");
    chmodSync(locked, 0o000);
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(searchNotes(notesDir, "cat")).toEqual({
        total: 2,
        more: false,
        next: null,
        hits: [
          { note: "2026-11-01", lines: ["- 08:00 fed the cat, see [[Some Title]]"] },
          { note: "Other", lines: ["- cat nap"] },
        ],
        unreadable: ["Locked"],
      });
      expect(backlinks(notesDir, "Some Title")).toEqual({ backlinks: ["2026-11-01"], unreadable: ["Locked"] });
      expect(resurface(notesDir, new Date(2026, 11, 1))).toEqual({ notes: ["2026-11-01"], unreadable: ["Locked"] });
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining("Locked.md"),
        expect.objectContaining({ code: "EACCES" }),
      );
    } finally {
      logged.mockRestore();
      chmodSync(locked, 0o644); // so afterEach can delete it
    }
  },
);

/** A note with no text: a daily note's created date comes from its name alone. */
const daily = (note: string) => ({ note, text: "" });
/** A titled note as ensureTitledNote writes it, created on `date`. */
const titled = (note: string, date: string) => ({ note, text: `# ${note}\n\nCreated ${date}\n\n- 2026-11-30 09:00 a thought\n` });

test("a daily note's created date is the date in its name, whatever its text says", () => {
  expect(createdDate(daily("2026-11-05"))).toBe("2026-11-05");
  expect(createdDate(daily("2026-02-30"))).toBeNull();
  expect(createdDate(daily("2026-11-5"))).toBeNull();
  expect(createdDate({ note: "2026-11-05", text: "# 2026-11-05\n\nCreated 2020-01-01\n" })).toBe("2026-11-05");
});

test("a titled note's created date is the Created line under its heading; without one it has none", () => {
  expect(createdDate(titled("Ideas", "2026-11-24"))).toBe("2026-11-24");
  expect(createdDate({ note: "Ideas", text: "# Ideas\r\n\r\nCreated 2026-11-24\r\n" })).toBe("2026-11-24");
  expect(createdDate({ note: "Ideas", text: "# Ideas\n\nCreated 2026-11-24" })).toBe("2026-11-24");
  expect(createdDate(daily("Ideas"))).toBeNull();
  expect(createdDate({ note: "Ideas", text: "# Ideas\n\n" })).toBeNull(); // made before dates were recorded
  expect(createdDate(titled("Ideas", "2026-02-30"))).toBeNull(); // not a date
  expect(createdDate({ note: "Ideas", text: "# Ideas\n\nCreated 2026-11-24 or so\n" })).toBeNull();
  // The same words further down the note are a thought, not the note's date.
  expect(createdDate({ note: "Ideas", text: "# Ideas\n\n- 09:00 x\nCreated 2020-01-01\n" })).toBeNull();
  expect(createdDate({ note: "Ideas", text: "Created 2020-01-01\n" })).toBeNull();
});

test("a note is old when it was created more than 7 days before the day it is opened", () => {
  const opened = new Date(2026, 11, 2, 9);
  expect(isOld(daily("2026-11-24"), opened)).toBe(true); // 8 days
  expect(isOld(daily("2026-11-25"), opened)).toBe(false); // 7 days
  expect(isOld(daily("2026-12-02"), opened)).toBe(false); // today
  expect(isOld(daily("2026-11-25"), new Date(2026, 11, 2, 23, 59))).toBe(false); // the time of day never counts
  expect(isOld(titled("Ideas", "2026-11-24"), opened)).toBe(true); // 8 days
  expect(isOld(titled("Ideas", "2026-11-25"), opened)).toBe(false); // 7 days
  expect(isOld({ note: "Ideas", text: "# Ideas\n\n" }, opened)).toBe(false); // no recorded date: never old
});

test("a daylight saving change never shifts the 7-day rule", () => {
  // bun test runs in UTC, which has no DST, so use a zone that has one; build the dates after setting it.
  // Restore the resolved zone: deleting TZ would leave New York in place for later tests.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  try {
    expect(isOld(daily("2026-03-02"), new Date(2026, 2, 10, 0, 30))).toBe(true); // 8 days across spring forward
    expect(isOld(daily("2026-10-27"), new Date(2026, 10, 3, 23, 30))).toBe(false); // 7 days across fall back
    expect(isOld(titled("Ideas", "2026-03-02"), new Date(2026, 2, 10, 0, 30))).toBe(true);
    expect(isOld(titled("Ideas", "2026-10-27"), new Date(2026, 10, 3, 23, 30))).toBe(false);
  } finally {
    process.env.TZ = zone;
  }
});

/** Creates an empty note file for each id, in the order given. */
const writeNotes = (dir: string, ids: string[]) => {
  mkdirSync(dir, { recursive: true });
  for (const id of ids) writeFileSync(join(dir, `${id}.md`), `# ${id}\n`);
};

test("listNotes lists the .md files in the notes folder, and nothing for a missing folder", () => {
  expect(listNotes(notesDir)).toEqual([]);
  writeNotes(notesDir, ["2026-11-01", "Ideas"]);
  writeFileSync(join(notesDir, "draft.txt"), "not a note");
  mkdirSync(join(notesDir, "folder.md"));
  expect(listNotes(notesDir).sort()).toEqual(["2026-11-01", "Ideas"]);
});

// `now` is 2026-11-05, so notes dated 2026-10-28 or earlier are old.
const oldFive = ["2026-10-01", "2026-10-09", "2026-10-15", "2026-10-20", "2026-10-28"];

test("resurface picks exactly 3 notes older than 7 days", () => {
  writeNotes(notesDir, [...oldFive, "2026-10-29", "2026-11-05", "Ideas"]);
  const picked = resurface(notesDir, now).notes;
  expect(picked).toHaveLength(3);
  expect(new Set(picked).size).toBe(3);
  for (const id of picked) expect(oldFive).toContain(id);
});

test("resurface picks old titled notes, never undated ones or ones 7 days old", () => {
  writeNotes(notesDir, ["2026-10-01", "Undated"]); // "Undated" has only its heading
  writeFileSync(join(notesDir, "Plans.md"), "# Plans\n\nCreated 2026-10-28\n\n"); // 8 days before now
  writeFileSync(join(notesDir, "Recent.md"), "# Recent\n\nCreated 2026-10-29\n\n"); // 7 days
  expect(resurface(notesDir, now).notes.sort()).toEqual(["2026-10-01", "Plans"]);
});

test("resurface with fewer than 3 old notes picks the ones there are", () => {
  expect(resurface(notesDir, now).notes).toEqual([]);
  writeNotes(notesDir, ["2026-10-01", "2026-10-09", "2026-11-01"]);
  expect(resurface(notesDir, now).notes.sort()).toEqual(["2026-10-01", "2026-10-09"]);
});

test("resurface picks the same notes all day, whatever order the files were made in", () => {
  writeNotes(notesDir, oldFive);
  const morning = resurface(notesDir, new Date(2026, 10, 5, 8, 0)).notes;
  expect(resurface(notesDir, new Date(2026, 10, 5, 23, 59)).notes).toEqual(morning);
  const restarted = join(root, "restarted");
  writeNotes(restarted, [...oldFive].reverse());
  expect(resurface(restarted, new Date(2026, 10, 5, 12, 0)).notes).toEqual(morning);
});

/** Asserts that for `days` days from `start`, each day's 3 notes differ, as a set, from the day before's. */
const expectEachDayDiffers = (start: Date, days: number) => {
  let before: string[] | null = null;
  for (let i = 0; i < days; i++) {
    const picked = resurface(notesDir, new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 9)).notes.sort();
    expect(picked).toHaveLength(3);
    if (before) expect(picked).not.toEqual(before);
    before = picked;
  }
};

test("resurface picks the same notes all through a local day outside UTC", () => {
  // bun test runs in UTC, where the local day and the UTC day agree; in New York they don't after 19:00.
  // Restore the resolved zone: deleting TZ would leave New York in place for later tests.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  try {
    writeNotes(notesDir, ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06"]);
    expect(resurface(notesDir, new Date(2026, 11, 24, 23, 59)).notes).toEqual(resurface(notesDir, new Date(2026, 11, 24, 8)).notes);
  } finally {
    process.env.TZ = zone;
  }
});

test("with 6 old notes, every day's pick differs from the day before's", () => {
  writeNotes(notesDir, ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06"]);
  expectEachDayDiffers(new Date(2026, 10, 5), 365);
});

test("a note that became old today never makes today's pick repeat yesterday's", () => {
  // 2027-05-23 becomes old on 2027-05-31. Yesterday's pick is checked among yesterday's old notes:
  // checked among today's, it would let today repeat it. Fixed by the dates.
  writeNotes(notesDir, ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2027-05-23"]);
  expect(resurface(notesDir, new Date(2027, 4, 30, 9)).notes).toEqual(["2026-10-05", "2026-10-01", "2026-10-02"]);
  expect(resurface(notesDir, new Date(2027, 4, 31, 9)).notes).toEqual(["2026-10-05", "2026-10-01", "2027-05-23"]);
});
