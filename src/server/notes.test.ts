import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendCapture,
  backlinks,
  createdDate,
  ensureTitledNote,
  isOld,
  localDate,
  noteIdForTitle,
  readNote,
  readToday,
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
    date: "2026-11-05",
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

test("today's note reads as just its heading before any capture, without creating it", () => {
  expect(readToday(notesDir, now)).toEqual({ date: "2026-11-05", text: "# 2026-11-05\n\n" });
  expect(existsSync(notesDir)).toBe(false);
});

const writeNote = (name: string, text: string) => {
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(join(notesDir, name), text);
};

test("search finds every note containing the word, with its matching lines, ignoring case, newest first", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 fed the Cat\n- 08:05 coffee\n");
  writeNote("2026-11-03.md", "# 2026-11-03\r\n\r\n- 10:00 no match here\r\n");
  writeNote("2026-11-04.md", "# 2026-11-04\n\n- 09:00 category theory\n- 09:30 CAT nap\n");
  writeNote("cat.txt", "cat cat cat");
  expect(searchNotes(notesDir, " cat ")).toEqual([
    { note: "2026-11-04", lines: ["- 09:00 category theory", "- 09:30 CAT nap"] },
    { note: "2026-11-01", lines: ["- 08:00 fed the Cat"] },
  ]);
});

test("a word in no note finds nothing, and so does an empty query", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 coffee\n");
  expect(searchNotes(notesDir, "zebra")).toEqual([]);
  expect(searchNotes(notesDir, "")).toEqual([]);
  expect(searchNotes(notesDir, "  \t ")).toEqual([]);
});

test("search with no notes folder finds nothing and does not create it", () => {
  expect(searchNotes(notesDir, "cat")).toEqual([]);
  expect(existsSync(notesDir)).toBe(false);
});

test("a day with no file is not a note: its bare heading is never found", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 coffee\n");
  // The real today, as searchNotes has no clock: a search that read today's note would find its heading.
  const today = localDate(new Date());
  expect(readToday(notesDir).text).toContain(today);
  expect(searchNotes(notesDir, today)).toEqual([]);
});

test("search over 1,000 notes finds exactly the notes with the word, within half a second", () => {
  mkdirSync(notesDir, { recursive: true });
  const expected = [];
  for (let i = 0; i < 1000; i++) {
    const name = `note-${String(i).padStart(4, "0")}`;
    const lines = Array.from({ length: 20 }, (_, n) => `- 09:${String(n).padStart(2, "0")} an ordinary thought, line ${n}`);
    if (i % 200 === 7) {
      lines[5] = "- 09:05 the word is marmalade";
      expected.unshift({ note: name, lines: [lines[5]] });
    }
    writeFileSync(join(notesDir, `${name}.md`), `# ${name}\n\n${lines.join("\n")}\n`);
  }
  const start = performance.now();
  const hits = searchNotes(notesDir, "marmalade");
  const ms = performance.now() - start;
  expect(hits).toEqual(expected);
  expect(hits).toHaveLength(5);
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

test("following a link creates the titled note with only its heading, and never overwrites it", () => {
  expect(ensureTitledNote(notesDir, " Some Title ")).toBe("Some Title");
  const path = join(notesDir, "Some Title.md");
  expect(readFileSync(path, "utf8")).toBe("# Some Title\n\n");
  writeFileSync(path, "# Some Title\n\nedited by hand\n");
  expect(ensureTitledNote(notesDir, "Some Title")).toBe("Some Title");
  expect(readFileSync(path, "utf8")).toBe("# Some Title\n\nedited by hand\n");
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

test("backlinks are every note linking to the note, newest first, by the note's id", () => {
  writeNote("2026-11-01.md", "# 2026-11-01\n\n- 08:00 see [[Some Title]]\n");
  writeNote("2026-11-04.md", "# 2026-11-04\n\n- 09:00 [[Other]]\n");
  writeNote("2026-11-05.md", "# 2026-11-05\n\n- 09:07 read [[ Some Title ]] and [[a/b]]\n");
  writeNote("Plans.md", "# Plans\n\n[[Some Title]]\n");
  expect(backlinks(notesDir, "Some Title")).toEqual(["Plans", "2026-11-05", "2026-11-01"]);
  expect(backlinks(notesDir, "a-b")).toEqual(["2026-11-05"]);
  expect(backlinks(notesDir, "Nobody")).toEqual([]);
});

test("a note is named ignoring letter case: one file, one id, and backlinks from every spelling", () => {
  writeNote("2026-11-20.md", "# 2026-11-20\n\n- 09:00 met [[Bob Smith]]\n");
  writeNote("2026-11-21.md", "# 2026-11-21\n\n- 09:00 called [[bob smith]]\n");
  expect(ensureTitledNote(notesDir, "Bob Smith")).toBe("Bob Smith");
  expect(ensureTitledNote(notesDir, "bob smith")).toBe("Bob Smith");
  expect(readdirSync(notesDir).sort()).toEqual(["2026-11-20.md", "2026-11-21.md", "Bob Smith.md"]);
  expect(readNote(notesDir, "BOB SMITH")).toEqual({ note: "Bob Smith", text: "# Bob Smith\n\n" });
  expect(backlinks(notesDir, "Bob Smith")).toEqual(["2026-11-21", "2026-11-20"]);
});

test("with no notes folder nothing links anywhere", () => {
  expect(backlinks(notesDir, "Some Title")).toEqual([]);
  expect(existsSync(notesDir)).toBe(false);
});

test("a daily note's created date is the date in its name; anything else has none", () => {
  expect(createdDate("2026-11-05")).toBe("2026-11-05");
  expect(createdDate("2026-02-30")).toBeNull();
  expect(createdDate("Ideas")).toBeNull();
  expect(createdDate("2026-11-5")).toBeNull();
});

test("a note is old when it was created more than 7 days before the day it is opened", () => {
  const opened = new Date(2026, 11, 2, 9);
  expect(isOld("2026-11-24", opened)).toBe(true); // 8 days
  expect(isOld("2026-11-25", opened)).toBe(false); // 7 days
  expect(isOld("2026-12-02", opened)).toBe(false); // today
  expect(isOld("Ideas", opened)).toBe(false); // titled notes have no created date yet
  expect(isOld("2026-11-25", new Date(2026, 11, 2, 23, 59))).toBe(false); // the time of day never counts
});

test("a daylight saving change never shifts the 7-day rule", () => {
  // bun test runs in UTC, which has no DST, so use a zone that has one; build the dates after setting it.
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    expect(isOld("2026-03-02", new Date(2026, 2, 10, 0, 30))).toBe(true); // 8 days across spring forward
    expect(isOld("2026-10-27", new Date(2026, 10, 3, 23, 30))).toBe(false); // 7 days across fall back
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
