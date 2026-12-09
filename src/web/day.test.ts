import { expect, jest, test } from "bun:test";
import { everyLocalMidnight } from "./day";

const HOUR = 60 * 60 * 1000;

test("runs once at each local midnight, across a 25-hour daylight-saving day, and not after stop", () => {
  const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  // Nov 1 2026 is the day New York falls back, so it lasts 25 hours.
  jest.useFakeTimers({ now: new Date("2026-11-01T00:30:00-04:00") });
  try {
    let runs = 0;
    const stop = everyLocalMidnight(() => runs++);
    jest.advanceTimersByTime(24 * HOUR + 29 * 60 * 1000); // 23:59 on Nov 1: a 24-hour timer would have fired
    expect(runs).toBe(0);
    jest.advanceTimersByTime(2 * 60 * 1000); // 00:01 on Nov 2
    expect(runs).toBe(1);
    jest.advanceTimersByTime(24 * HOUR); // 00:01 on Nov 3
    expect(runs).toBe(2);
    stop();
    jest.advanceTimersByTime(48 * HOUR);
    expect(runs).toBe(2);
  } finally {
    jest.useRealTimers();
    process.env.TZ = before;
  }
});
