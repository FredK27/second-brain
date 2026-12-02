import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server/app";
import { openDb, recordEvent } from "../src/server/db";
import { localDate } from "../src/server/notes";
import { lastDays, statsReport } from "./stats";

test("with no database at all, stats prints 14 zero rows and zero totals, and creates no file", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.exitCode).toBe(0);
    const lines = p.stdout.toString().trimEnd().split(/\r?\n/);
    expect(lines).toHaveLength(17);
    expect(lines[0]).toBe("date        captured  old_opened");
    for (const row of lines.slice(1, 15)) expect(row).toMatch(/^\d{4}-\d\d-\d\d {2}0 {9}0$/);
    expect(lines[14]).toStartWith(localDate(new Date()));
    expect(lines[15]).toBe("captured total=0 avg_per_day=0.0 days_with_any=0/14");
    expect(lines[16]).toBe("old_opened total=0 days_with_any=0/14");
    expect(existsSync(join(empty, "app.db"))).toBe(false);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("each event counts on its own day; the summary totals, averages and counts days", () => {
  const db = openDb(":memory:");
  try {
    for (let i = 0; i < 3; i++) recordEvent(db, "note_captured", { day: "2026-11-12" });
    recordEvent(db, "note_captured", { day: "2026-10-30" });
    recordEvent(db, "old_note_opened", { day: "2026-11-12" });
    recordEvent(db, "note_captured", { day: "2026-10-29" }); // outside the window
    recordEvent(db, "note_captured"); // no day recorded
    expect(statsReport(db, new Date(2026, 10, 12, 15, 0))).toBe(
      [
        "date        captured  old_opened",
        "2026-10-30  1         0",
        "2026-10-31  0         0",
        "2026-11-01  0         0",
        "2026-11-02  0         0",
        "2026-11-03  0         0",
        "2026-11-04  0         0",
        "2026-11-05  0         0",
        "2026-11-06  0         0",
        "2026-11-07  0         0",
        "2026-11-08  0         0",
        "2026-11-09  0         0",
        "2026-11-10  0         0",
        "2026-11-11  0         0",
        "2026-11-12  3         1",
        "captured total=4 avg_per_day=0.3 days_with_any=2/14",
        "old_opened total=1 days_with_any=1/14",
      ].join("\n"),
    );
  } finally {
    db.close();
  }
});

test("the 14 days are consecutive across a month end and a DST change", () => {
  expect(lastDays(new Date(2026, 2, 10))).toEqual([
    "2026-02-25", "2026-02-26", "2026-02-27", "2026-02-28",
    ...Array.from({ length: 10 }, (_, i) => `2026-03-${String(i + 1).padStart(2, "0")}`),
  ]);
  expect(lastDays(new Date(2026, 10, 5))).toEqual([
    ...Array.from({ length: 9 }, (_, i) => `2026-10-${23 + i}`),
    ...Array.from({ length: 5 }, (_, i) => `2026-11-0${i + 1}`),
  ]);
});

test("three captures through the app, then a restart, show captured 3 for today", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stats-test-"));
  const dbPath = join(dir, "app.db");
  let db = openDb(dbPath);
  try {
    const app = createApp(db, join(dir, "notes"));
    for (const text of ["one", "two", "three"]) {
      const res = await app.request("/api/captures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      expect(res.status).toBe(201);
    }
    db.close();
    db = openDb(dbPath);
    const lines = statsReport(db).split("\n");
    expect(lines[14]).toBe(`${localDate(new Date())}  3         0`);
    expect(lines[15]).toBe("captured total=3 avg_per_day=0.2 days_with_any=1/14");
  } finally {
    db.close(); // close before deleting: Windows refuses to delete an open file
    rmSync(dir, { recursive: true, force: true });
  }
});
