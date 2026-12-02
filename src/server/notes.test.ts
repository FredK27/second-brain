import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendCapture, readToday } from "./notes";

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
