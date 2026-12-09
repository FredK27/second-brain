import { afterEach, beforeEach, expect, jest, setSystemTime, test } from "bun:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { App } from "./App";

// Renders the real App in the DOM that bunfig.toml preloads, with a fake server behind fetch,
// and drives it the way the owner does: press n, type, press Enter.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const today = { note: "2026-11-05", text: "# 2026-11-05\n\n" };
const saved = { note: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n", backlinks: [] };

let root: Root;
let container: HTMLElement;
let posts: number;
let answerCapture: (body: unknown) => Promise<Response>;
let answerSearch: (url: string) => Promise<Response>;
let answerOpen: (url: string) => Promise<Response>;
let answerCreate: (body: unknown) => Promise<Response>;
let resurfaced: { notes: string[]; unreadable: string[] } | { error: string };
let todayAnswer: object;
let answerToday: () => Promise<Response>;
let resurfacedGets: number;
let habitAnswer: object;
let habitGets: number;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  posts = 0;
  resurfacedGets = 0;
  resurfaced = { notes: ["2026-10-01", "2026-10-09", "2026-10-15"], unreadable: [] };
  todayAnswer = today;
  answerToday = async () => Response.json(todayAnswer);
  habitAnswer = { today: 0, streak: 0 };
  habitGets = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === "/api/habit") {
      habitGets++;
      return Response.json(habitAnswer);
    }
    if (url === "/api/today") return answerToday();
    if (url === "/api/resurfaced") {
      resurfacedGets++;
      return Response.json(resurfaced, { status: "error" in resurfaced ? 500 : 200 });
    }
    if (url.startsWith("/api/search")) return answerSearch(url);
    if (url.startsWith("/api/notes/")) return answerOpen(url);
    if (url === "/api/notes") return answerCreate(JSON.parse(String(init?.body)));
    if (url !== "/api/captures") throw new Error(`unexpected fetch ${url}`);
    posts++;
    return answerCapture(JSON.parse(String(init?.body)));
  }) as typeof fetch;
  container = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
  setSystemTime(); // back to the real clock
});

const input = () => container.querySelector("input") as HTMLInputElement;
const alertText = () => container.querySelector("[role=alert]")?.textContent ?? null;
const noteText = () => container.querySelector("pre")?.textContent;

async function press(key: string, target: EventTarget = document.body) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

async function type(text: string) {
  await press("n");
  expect(document.activeElement).toBe(input());
  await act(async () => {
    // React tracks the value it last set, so type through the native setter, as a browser does.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("a failed save keeps the typed text in the box and shows the error", async () => {
  answerCapture = async () => Response.json({ error: "Could not save: disk full" }, { status: 500 });
  await type("hi");
  await press("Enter", input());
  expect(alertText()).toBe("Could not save: disk full");
  expect(input().value).toBe("hi");
  expect(noteText()).toBe(today.text);
});

test("a saved capture clears the box and shows the server's note", async () => {
  answerCapture = async () => Response.json(saved, { status: 201 });
  await type("hi");
  await press("Enter", input());
  expect(input().value).toBe("");
  expect(noteText()).toBe(saved.text);
  expect(alertText()).toBeNull();
});

test("pressing Enter twice before the save answers sends one capture", async () => {
  let answer!: () => void;
  answerCapture = () => new Promise((resolve) => (answer = () => resolve(Response.json(saved, { status: 201 }))));
  await type("hi");
  await press("Enter", input());
  await press("Enter", input());
  expect(posts).toBe(1);
  await act(async () => answer());
  expect(noteText()).toBe(saved.text);
});

const searchBox = () => container.querySelector("input[type=search]") as HTMLInputElement;

async function search(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(searchBox(), text);
    searchBox().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const results = () => container.querySelector("ul[aria-label='Search results']");
type Hit = { note: string; lines: string[] };
/**
 * The server's answer to a search: one page of hits, the total, whether more follow, the cursor for
 * the next page (a daily note's sort key, `<date>/<id>`, when more follow), and the notes it could not read.
 */
const page = (hits: Hit[], total = hits.length, more = false, unreadable: string[] = []) =>
  Response.json({ total, hits, more, next: more ? `${hits.at(-1)!.note}/${hits.at(-1)!.note}` : null, unreadable });

test("typing in Search shows each note containing the word, with its matching lines", async () => {
  answerSearch = async (url) => {
    expect(url).toBe("/api/search?q=cat");
    return page([
      { note: "2026-11-04", lines: ["- 09:30 cat nap", "- 10:00 category"] },
      { note: "2026-11-01", lines: ["- 08:00 fed the cat"] },
    ]);
  };
  await search("cat");
  const shown = [...results()!.querySelectorAll("li")].map((li) => li.textContent);
  expect(shown).toEqual(["2026-11-04- 09:30 cat nap- 10:00 category", "2026-11-01- 08:00 fed the cat"]);
  expect(container.textContent).toContain("2 notes contain “cat”.");
  expect(showMoreButton()).toBeUndefined(); // every match is shown
  expect(posts).toBe(0);
});

test("a word in no note shows an empty result, not an error", async () => {
  answerSearch = async () => page([]);
  await search(" zebra ");
  expect(container.textContent).toContain("No notes contain “zebra”.");
  expect(alertText()).toBeNull();
});

test("an empty result for a long word wraps inside the column instead of widening the page", async () => {
  const long = "x".repeat(200);
  answerSearch = async () => page([]);
  await search(long);
  const empty = [...container.querySelectorAll("p")].find((p) => p.textContent?.startsWith("No notes contain"));
  expect(empty?.textContent).toBe(`No notes contain “${long}”.`);
  expect(empty!.style.overflowWrap).toBe("anywhere");
});

test("a long note name in the search results wraps inside the column instead of widening the page", async () => {
  const long = "n".repeat(200);
  answerSearch = async () => page([{ note: long, lines: ["- 09:30 cat nap"] }]);
  await search("cat");
  const button = results()!.querySelector("li button") as HTMLButtonElement;
  expect(button.textContent).toBe(long);
  expect(button.style.overflowWrap).toBe("anywhere");
});

const resultLine = () => results()!.querySelector("li div") as HTMLDivElement;
const marks = () => [...resultLine().querySelectorAll("mark")].map((m) => m.textContent);

test("each occurrence of the searched word in a result line is marked, ignoring case, and the line reads as before", async () => {
  const line = "- 09:14 Plant the Garden before the GARDEN show";
  answerSearch = async () => page([{ note: "2026-11-04", lines: [line] }]);
  await search(" garden ");
  expect(marks()).toEqual(["Garden", "GARDEN"]);
  expect(resultLine().textContent).toBe(line);
});

test("a query with HTML in it is marked as text, never as markup", async () => {
  answerSearch = async () => page([{ note: "2026-11-04", lines: ["- 09:14 the <b> tag"] }]);
  await search("<b>");
  expect(marks()).toEqual(["<b>"]);
  expect(results()!.querySelector("b")).toBeNull();
});

test("a line with a link keeps its text, with the word marked inside the link", async () => {
  answerSearch = async () => page([{ note: "2026-11-04", lines: ["- 09:14 read [[Garden]]"] }]);
  await search("garden");
  expect(marks()).toEqual(["Garden"]);
  expect(resultLine().textContent).toBe("- 09:14 read [[Garden]]");
});

test("a long marked word wraps inside the column instead of widening the page", async () => {
  const long = "x".repeat(200);
  answerSearch = async () => page([{ note: "2026-11-04", lines: [long] }]);
  await search(long);
  expect(marks()).toEqual([long]);
  expect(resultLine().style.overflowWrap).toBe("anywhere");
});

test("notes the server could not read are named above the results, which still show", async () => {
  answerSearch = async () => page([{ note: "2026-11-04", lines: ["- 09:30 cat nap"] }], 1, false, ["Locked"]);
  await search("cat");
  expect(container.querySelector("[role=status]")?.textContent).toBe(
    "Some notes could not be read, so they are not included: Locked.",
  );
  expect(results()!.querySelectorAll("li")).toHaveLength(1);
  expect(alertText()).toBeNull();
});

const opened = () => container.querySelector("article[aria-label='Opened note']");
const resultButton = () => results()!.querySelector("li button") as HTMLButtonElement;
const click = (el: HTMLElement) => act(async () => el.click());
const old = { note: "2026-11-04", text: "# 2026-11-04\n\n- 09:30 cat nap\n", backlinks: [] };

async function searchCat() {
  answerSearch = async () => page([{ note: "2026-11-04", lines: ["- 09:30 cat nap"] }]);
  await search("cat");
}

test("clicking a search result opens that note and shows its text under its heading, once", async () => {
  const urls: string[] = [];
  answerOpen = async (url) => {
    urls.push(url);
    return Response.json(old);
  };
  await searchCat();
  expect(resultButton().textContent).toBe("2026-11-04");
  await click(resultButton());
  expect(urls).toEqual(["/api/notes/2026-11-04"]);
  expect(opened()?.querySelector("h2")?.textContent).toBe("2026-11-04");
  expect(opened()?.querySelector("pre")?.textContent).toBe("- 09:30 cat nap\n");
  expect(opened()?.parentElement).toBe(document.activeElement as HTMLElement); // focus moves to the note, scrolling it into view
  expect(noteText()).toBe(today.text); // today's note is still the first on screen
});

test("a note that can't be opened shows the error and keeps the results", async () => {
  answerOpen = async () => Response.json({ error: "No note named “2026-11-04”" }, { status: 404 });
  await searchCat();
  await click(resultButton());
  expect(alertText()).toBe("No note named “2026-11-04”");
  expect(container.querySelector("[role=alert]")?.parentElement).toBe(document.activeElement as HTMLElement);
  expect(opened()).toBeNull();
  expect(results()!.querySelectorAll("li")).toHaveLength(1);
});

const closeButton = () => [...opened()!.querySelectorAll("button")].find((b) => b.textContent === "Close")!;

test("Close hides the opened note and returns focus to the result that opened it", async () => {
  answerSearch = async () =>
    page([
      { note: "2026-11-04", lines: ["- 09:30 cat nap"] },
      { note: "2026-11-01", lines: ["- 08:00 fed the cat"] },
    ]);
  answerOpen = async () => Response.json({ note: "2026-11-01", text: "# 2026-11-01\n\n- 08:00 fed the cat\n", backlinks: [] });
  await search("cat");
  const second = results()!.querySelectorAll("li button")[1] as HTMLButtonElement;
  await click(second);
  await click(closeButton());
  expect(opened()).toBeNull();
  expect(document.activeElement).toBe(second); // the opening result, not the first one
});

test("Close returns focus to the search box when the result that opened it is gone", async () => {
  answerOpen = async () => Response.json(old);
  await searchCat();
  await click(resultButton());
  answerSearch = async () => page([]);
  await search("zebra");
  await click(closeButton());
  expect(opened()).toBeNull();
  expect(document.activeElement).toBe(searchBox());
});

const showMoreButton = () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Show more");
const hitsFor = (days: number[]) => days.map((d) => ({ note: `2026-10-${String(d).padStart(2, "0")}`, lines: [`- 08:00 cat ${d}`] }));
const resultNames = () => [...results()!.querySelectorAll("li > button")].map((b) => b.textContent);

/** Searches "cat" with 3 matching notes: a page of 2, then a page of 1. */
async function searchPaged(urls: string[] = []) {
  answerSearch = async (url) => {
    urls.push(url);
    return url.includes("before=") ? page(hitsFor([10]), 3) : page(hitsFor([31, 20]), 3, true);
  };
  await search("cat");
}

test("a search shows the total and its first page; Show more is a button that adds the next page and moves focus to it", async () => {
  const urls: string[] = [];
  await searchPaged(urls);
  expect(container.textContent).toContain("3 notes contain “cat”.");
  expect(resultNames()).toEqual(["2026-10-31", "2026-10-20"]);
  expect(showMoreButton()?.type).toBe("button"); // reached with Tab, pressed with Enter or Space
  expect(results()!.contains(showMoreButton()!)).toBe(false);

  await click(showMoreButton()!);
  expect(urls).toEqual(["/api/search?q=cat", "/api/search?q=cat&before=2026-10-20%2F2026-10-20"]);
  expect(resultNames()).toEqual(["2026-10-31", "2026-10-20", "2026-10-10"]);
  expect(document.activeElement?.textContent).toBe("2026-10-10"); // the first new result
  expect(showMoreButton()).toBeUndefined(); // the last page
});

test("Close after opening a result from the next page returns focus to that result", async () => {
  answerOpen = async () => Response.json({ note: "2026-10-10", text: "# 2026-10-10\n\n- 08:00 cat 10\n", backlinks: [] });
  await searchPaged();
  await click(showMoreButton()!);
  const added = results()!.querySelectorAll("li > button")[2] as HTMLButtonElement;
  await click(added);
  await click(closeButton());
  expect(document.activeElement).toBe(added);
});

test("a new query after Show more starts again from its first page", async () => {
  await searchPaged();
  await click(showMoreButton()!);
  answerSearch = async (url) => {
    expect(url).toBe("/api/search?q=dog");
    return page(hitsFor([5, 4]), 30, true);
  };
  await search("dog");
  expect(resultNames()).toEqual(["2026-10-05", "2026-10-04"]);
  expect(container.textContent).toContain("30 notes contain “dog”.");
});

test("a failed Show more keeps the results and the button, and says why, wrapping inside the column", async () => {
  await searchPaged();
  answerSearch = async () => Response.json({ error: `Could not search: ${"e".repeat(200)}` }, { status: 500 });
  showMoreButton()!.focus(); // as a keyboard user reaches it
  await click(showMoreButton()!);
  expect(resultNames()).toEqual(["2026-10-31", "2026-10-20"]);
  expect(alertText()).toBe(`Could not search: ${"e".repeat(200)}`);
  expect((container.querySelector("[role=alert]") as HTMLElement).style.overflowWrap).toBe("anywhere");
  expect(document.activeElement).toBe(showMoreButton()!); // pressing it again retries
});

const oldNotes = () => container.querySelector("section[aria-label='Old notes']")!;
const oldButtons = () => [...oldNotes().querySelectorAll("button")];
/** Shows the home screen again, as on a reload, with `ids` as the day's old notes and `unreadable` as the notes skipped. */
async function reload(ids: string[], unreadable: string[] = []) {
  resurfaced = { notes: ids, unreadable };
  act(() => root.unmount());
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
}

test("today's note that couldn't be read is named, and the rest of the home screen still loads", async () => {
  todayAnswer = { note: "2026-11-05", text: "", unreadable: ["2026-11-05"] };
  await reload(["2026-10-01"]);
  expect(container.querySelector("[role=status]")?.textContent).toBe(
    "Some notes could not be read, so they are not included: 2026-11-05.",
  );
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-01"]);
  expect(alertText()).toBeNull();
});

test("the home screen shows the day's 3 old notes without a search", async () => {
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-01", "2026-10-09", "2026-10-15"]);
  expect(oldNotes().textContent).not.toContain("older than 7 days");
});

test("with fewer than 3 old notes, the home screen shows the ones there are and says so", async () => {
  await reload(["2026-10-01", "2026-10-09"]);
  expect(oldButtons()).toHaveLength(2);
  expect(oldNotes().textContent).toContain("Only 2 notes are older than 7 days.");
  await reload([]);
  expect(oldButtons()).toHaveLength(0);
  expect(oldNotes().textContent).toContain("No notes older than 7 days yet.");
});

test("old notes skipped because they couldn't be read are named under From your notes, beside the ones that show", async () => {
  await reload(["2026-10-01"], ["Locked"]);
  expect(oldNotes().querySelector("[role=status]")?.textContent).toBe(
    "Some notes could not be read, so they are not included: Locked.",
  );
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-01"]);
  await reload(["2026-10-01"]);
  expect(oldNotes().querySelector("[role=status]")).toBeNull();
});

/** Moves the clock `days` days on and gives the window focus, as when the owner comes back to the tab. */
async function focusAfter(days: number) {
  setSystemTime(new Date(Date.now() + days * 24 * 60 * 60 * 1000));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
}

test("left open past midnight, the old notes change to the new day's on focus, and focus on the same day asks nothing", async () => {
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-01", "2026-10-09", "2026-10-15"]);
  expect(resurfacedGets).toBe(1);
  await focusAfter(0);
  expect(resurfacedGets).toBe(1);
  resurfaced = { notes: ["2026-10-02", "2026-10-10", "2026-10-16"], unreadable: [] };
  await focusAfter(1);
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-02", "2026-10-10", "2026-10-16"]);
  expect(resurfacedGets).toBe(2);
});

test("left open past midnight in a focused tab, a capture that rolls today's note over shows the new day's old notes", async () => {
  setSystemTime(new Date(Date.now() + 24 * 60 * 60 * 1000)); // no focus event: the tab never lost it
  resurfaced = { notes: ["2026-10-02", "2026-10-10", "2026-10-16"], unreadable: [] };
  answerCapture = async () => Response.json({ note: "2026-11-06", text: "# 2026-11-06\n\n- 00:10 hi\n", backlinks: [] }, { status: 201 });
  await type("hi");
  await press("Enter", input());
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-02", "2026-10-10", "2026-10-16"]);
  expect(resurfacedGets).toBe(2);
});

test("left open and untouched across local midnight, today's note, the count, streak and old notes change to the new day's", async () => {
  const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = "America/New_York";
  // A fresh page rendered under the fake clock, so its midnight timer is a fake one.
  act(() => root.unmount());
  jest.useFakeTimers({ now: new Date("2026-11-05T23:59:00-05:00") }); // 04:59 on Nov 6 in UTC
  try {
    habitAnswer = { today: 3, streak: 4 };
    await act(async () => {
      root = createRoot(container);
      root.render(<App />);
    });
    expect(habitText()).toBe("Today: 3 captured · Streak: 4 days");
    expect(noteText()).toBe(today.text);
    const gets = { habit: habitGets, old: resurfacedGets };
    habitAnswer = { today: 0, streak: 4 };
    resurfaced = { notes: ["2026-10-02", "2026-10-10", "2026-10-16"], unreadable: [] };
    todayAnswer = { note: "2026-11-06", text: "# 2026-11-06\n\n" };
    await act(async () => {
      jest.advanceTimersByTime(30_000); // 23:59:30: nothing polls
    });
    expect({ habit: habitGets, old: resurfacedGets }).toEqual(gets);
    await act(async () => {
      jest.advanceTimersByTime(60_000); // 00:00:30 on Nov 6, with no focus, visibility or capture
    });
    expect(noteText()).toBe("# 2026-11-06\n\n");
    expect(habitText()).toBe("Today: 0 captured · Streak: 4 days");
    expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-02", "2026-10-10", "2026-10-16"]);
    expect({ habit: habitGets, old: resurfacedGets }).toEqual({ habit: gets.habit + 1, old: gets.old + 1 });
  } finally {
    jest.useRealTimers();
    process.env.TZ = before;
  }
});

test("a failed reload of today's note says why, and the next reload that succeeds clears it", async () => {
  answerToday = async () => new Response("oops", { status: 500, statusText: "Internal Server Error" });
  await focusAfter(0);
  expect(alertText()).toBe("Could not load today's note: 500 Internal Server Error");
  expect(noteText()).toBe(today.text);
  answerToday = async () => Response.json(todayAnswer);
  await focusAfter(0);
  expect(alertText()).toBeNull();
});

test("a reload on focus that answers after a capture never replaces the capture", async () => {
  let answer!: () => void;
  answerToday = () => new Promise((resolve) => (answer = () => resolve(Response.json(today))));
  await focusAfter(0);
  answerCapture = async () => Response.json(saved, { status: 201 });
  await type("hi");
  await press("Enter", input());
  expect(noteText()).toBe(saved.text);
  await act(async () => answer());
  expect(noteText()).toBe(saved.text);
});

test("a reload of today's note that succeeds after a failed save keeps the save's error and the typed text", async () => {
  answerCapture = async () => Response.json({ error: "Could not save: disk full" }, { status: 500 });
  await type("hi");
  await press("Enter", input());
  await focusAfter(0);
  expect(alertText()).toBe("Could not save: disk full");
  expect(input().value).toBe("hi");
});

test("a failed reload of the old notes on a new day shows the error under From your notes", async () => {
  resurfaced = { error: "Could not load old notes: EACCES" };
  await focusAfter(1);
  expect(oldNotes().querySelector("[role=alert]")?.textContent).toBe("Could not load old notes: EACCES");
});

test("a first heading that differs from the note's name is shown, not hidden", async () => {
  answerOpen = async () => Response.json({ ...old, text: "# Cat naps, by hand\n\n- 09:30 cat nap\n" });
  await searchCat();
  await click(resultButton());
  expect(opened()?.querySelector("h2")?.textContent).toBe("2026-11-04");
  expect(opened()?.querySelector("pre")?.textContent).toBe("# Cat naps, by hand\n\n- 09:30 cat nap\n");
});

test("clicking an old note opens it through the same open as search, which the server counts", async () => {
  const urls: string[] = [];
  answerOpen = async (url) => {
    urls.push(url);
    return Response.json({ note: "2026-10-09", text: "# 2026-10-09\n\n- 08:00 old idea\n", backlinks: [] });
  };
  await click(oldButtons()[1]!);
  expect(urls).toEqual(["/api/notes/2026-10-09"]);
  expect(opened()?.querySelector("pre")?.textContent).toBe("- 08:00 old idea\n");
});

const linked = { note: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 read [[Some Title]]\n", backlinks: [] };
const someTitle = { note: "Some Title", text: "# Some Title\n\n", backlinks: ["2026-11-05"] };
const button = (within: Element | null, name: string) =>
  [...(within?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name) as HTMLButtonElement;
const backlinks = () => opened()?.querySelector("section[aria-label='Backlinks']");

async function captureLink() {
  answerCapture = async () => Response.json(linked, { status: 201 });
  await type("read [[Some Title]]");
  await press("Enter", input());
}

test("clicking a link creates its note, opens it, and lists today's note under Backlinks; a backlink opens", async () => {
  const calls: string[] = [];
  answerCreate = async (body) => {
    calls.push(`POST /api/notes ${JSON.stringify(body)}`);
    return Response.json({ note: "Some Title" });
  };
  answerOpen = async (url) => {
    calls.push(`GET ${url}`);
    return Response.json(url === "/api/notes/Some%20Title" ? someTitle : { note: "2026-11-05", text: linked.text, backlinks: [] });
  };
  await captureLink();
  await click(button(container.querySelector("pre"), "Some Title"));
  expect(calls).toEqual(['POST /api/notes {"title":"Some Title"}', "GET /api/notes/Some%20Title"]);
  expect(opened()?.querySelector("h2")?.textContent).toBe("Some Title");
  expect(backlinks()?.textContent).toBe("Backlinks2026-11-05");
  await click(button(backlinks()!, "2026-11-05"));
  expect(calls.at(-1)).toBe("GET /api/notes/2026-11-05");
  expect(opened()?.querySelector("h2")?.textContent).toBe("2026-11-05");
  expect(backlinks()?.textContent).toBe("BacklinksNo notes link here.");
  expect(posts).toBe(1); // following links is not capturing
});

test("an opened note's Backlinks name the notes that could not be read, beside the ones listed", async () => {
  answerCreate = async () => Response.json({ note: "Some Title" });
  answerOpen = async () => Response.json({ ...someTitle, unreadable: ["Locked"] });
  await captureLink();
  await click(button(container.querySelector("pre"), "Some Title"));
  expect(button(backlinks()!, "2026-11-05")).toBeTruthy();
  expect(backlinks()?.querySelector("[role=status]")?.textContent).toBe(
    "Some notes could not be read, so they are not included: Locked.",
  );
});

const captureLabel = () => input().closest("label")?.textContent;

test("with a note open, a capture goes into it and shows there, scrolled into view, with the server's backlinks; with none open, into today's note", async () => {
  const bodies: unknown[] = [];
  const ideas = { note: "Ideas", text: "# Ideas\n\n", backlinks: ["2026-11-01"] };
  const savedIdeas = { note: "Ideas", text: "# Ideas\n\n- 2026-11-05 09:07 hi\n", backlinks: ["2026-11-02", "2026-11-01"] };
  const scrolled: [Element, unknown][] = [];
  const realScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element, arg?: unknown) {
    scrolled.push([this, arg]);
  };
  answerOpen = async () => Response.json(ideas);
  answerCapture = async (body) => {
    bodies.push(body);
    return Response.json((body as { note?: string }).note ? savedIdeas : saved, { status: 201 });
  };
  expect(captureLabel()).toBe("Capture (press n)");
  await click(oldButtons()[0]!);
  expect(captureLabel()).toBe("Capture into Ideas (press n)");

  await type("hi");
  await press("Enter", input());
  Element.prototype.scrollIntoView = realScroll;
  expect(bodies).toEqual([{ text: "hi", note: "Ideas" }]);
  expect(opened()?.querySelector("pre")?.textContent).toBe("- 2026-11-05 09:07 hi\n");
  // Only the capture scrolled, to the new last line: opening the note scrolls it by focusing it.
  const pre = opened()?.querySelector("pre");
  expect(scrolled.map(([el, arg]) => [el === pre, arg])).toEqual([[true, { block: "end" }]]);
  expect(backlinks()?.textContent).toBe("Backlinks2026-11-022026-11-01"); // the server's, without reopening
  expect(noteText()).toBe(today.text);
  expect(input().value).toBe("");
  expect(document.activeElement).toBe(input()); // the next thought, even one starting with n, is typed

  await click(button(opened(), "Close"));
  expect(captureLabel()).toBe("Capture (press n)");
  await type("hi");
  await press("Enter", input());
  expect(bodies.at(-1)).toEqual({ text: "hi" });
  expect(noteText()).toBe(saved.text);
});

const habitText = () => container.querySelector("[aria-label='Capture habit']")?.textContent;

test("under the capture box, the home screen shows today's capture count and the streak", async () => {
  expect(habitText()).toBe("Today: 0 captured · Streak: 0 days");
  expect(container.querySelector("label")?.nextElementSibling?.getAttribute("aria-label")).toBe("Capture habit");
});

test("a capture updates the count without a reload, whether into today's note or an open note", async () => {
  // The count rises only when a capture reaches the server, so a count asked for before the save shows the old number.
  let captured = 0;
  answerCapture = async (body) => {
    habitAnswer = { today: ++captured, streak: 1 };
    return Response.json((body as { note?: string }).note ? { note: "Ideas", text: "# Ideas\n\n- 2026-11-05 09:08 hi\n", backlinks: [] } : saved, { status: 201 });
  };
  await type("hi");
  await press("Enter", input());
  expect(habitText()).toBe("Today: 1 captured · Streak: 1 day");

  answerOpen = async () => Response.json({ note: "Ideas", text: "# Ideas\n\n", backlinks: [] });
  await click(oldButtons()[0]!);
  await type("hi");
  await press("Enter", input());
  expect(habitText()).toBe("Today: 2 captured · Streak: 1 day");
});

test("coming back to the page asks for the count again, so a new day shows without a reload", async () => {
  expect(habitGets).toBe(1);
  habitAnswer = { today: 0, streak: 3 };
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(habitGets).toBe(2);
  expect(habitText()).toBe("Today: 0 captured · Streak: 3 days");
});

test("a count that can't be loaded says why, under the capture box", async () => {
  habitAnswer = { error: "Could not count captures: the app's data could not be read." };
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(habitText()).toBeUndefined();
  expect(container.querySelector("label")?.nextElementSibling?.textContent).toBe(
    "Could not count captures: the app's data could not be read.",
  );
});
