// When the local day changes, kept free of React so `bun test` covers it.

/**
 * Calls `run` at each local midnight while the page is open: one timer at a time, set for the next
 * local midnight and set again after it fires, so nothing polls. The next midnight comes from the
 * local Date constructor, so days of 23 or 25 hours (daylight saving) end at the right moment, and a
 * timer that fires early or late is corrected by the next one. Returns `stop()`.
 */
export function everyLocalMidnight(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const arm = () => {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(() => {
      run();
      arm();
    }, next.getTime() - now.getTime());
  };
  arm();
  return () => clearTimeout(timer);
}
