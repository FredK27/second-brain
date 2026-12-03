import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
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
let resurfaced: string[] | { error: string };
let resurfacedGets: number;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  posts = 0;
  resurfacedGets = 0;
  resurfaced = ["2026-10-01", "2026-10-09", "2026-10-15"];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === "/api/today") return Response.json(today);
    if (url === "/api/resurfaced") {
      resurfacedGets++;
      return Response.json(resurfaced, { status: Array.isArray(resurfaced) ? 200 : 500 });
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

test("typing in Search shows each note containing the word, with its matching lines", async () => {
  answerSearch = async (url) => {
    expect(url).toBe("/api/search?q=cat");
    return Response.json([
      { note: "2026-11-04", lines: ["- 09:30 cat nap", "- 10:00 category"] },
      { note: "2026-11-01", lines: ["- 08:00 fed the cat"] },
    ]);
  };
  await search("cat");
  const shown = [...results()!.querySelectorAll("li")].map((li) => li.textContent);
  expect(shown).toEqual(["2026-11-04- 09:30 cat nap- 10:00 category", "2026-11-01- 08:00 fed the cat"]);
  expect(posts).toBe(0);
});

test("a word in no note shows an empty result, not an error", async () => {
  answerSearch = async () => Response.json([]);
  await search(" zebra ");
  expect(container.textContent).toContain("No notes contain “zebra”.");
  expect(alertText()).toBeNull();
});

test("an empty result for a long word wraps inside the column instead of widening the page", async () => {
  const long = "x".repeat(200);
  answerSearch = async () => Response.json([]);
  await search(long);
  const empty = [...container.querySelectorAll("p")].find((p) => p.textContent?.startsWith("No notes contain"));
  expect(empty?.textContent).toBe(`No notes contain “${long}”.`);
  expect(empty!.style.overflowWrap).toBe("anywhere");
});

test("a long note name in the search results wraps inside the column instead of widening the page", async () => {
  const long = "n".repeat(200);
  answerSearch = async () => Response.json([{ note: long, lines: ["- 09:30 cat nap"] }]);
  await search("cat");
  const button = results()!.querySelector("li button") as HTMLButtonElement;
  expect(button.textContent).toBe(long);
  expect(button.style.overflowWrap).toBe("anywhere");
});

const opened = () => container.querySelector("article[aria-label='Opened note']");
const resultButton = () => results()!.querySelector("li button") as HTMLButtonElement;
const click = (el: HTMLElement) => act(async () => el.click());
const old = { note: "2026-11-04", text: "# 2026-11-04\n\n- 09:30 cat nap\n", backlinks: [] };

async function searchCat() {
  answerSearch = async () => Response.json([{ note: "2026-11-04", lines: ["- 09:30 cat nap"] }]);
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
    Response.json([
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
  answerSearch = async () => Response.json([]);
  await search("zebra");
  await click(closeButton());
  expect(opened()).toBeNull();
  expect(document.activeElement).toBe(searchBox());
});

const oldNotes = () => container.querySelector("section[aria-label='Old notes']")!;
const oldButtons = () => [...oldNotes().querySelectorAll("button")];
/** Shows the home screen again, as on a reload, with `ids` as the day's old notes. */
async function reload(ids: string[]) {
  resurfaced = ids;
  act(() => root.unmount());
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
}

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
  resurfaced = ["2026-10-02", "2026-10-10", "2026-10-16"];
  await focusAfter(1);
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-02", "2026-10-10", "2026-10-16"]);
  expect(resurfacedGets).toBe(2);
});

test("left open past midnight in a focused tab, a capture that rolls today's note over shows the new day's old notes", async () => {
  setSystemTime(new Date(Date.now() + 24 * 60 * 60 * 1000)); // no focus event: the tab never lost it
  resurfaced = ["2026-10-02", "2026-10-10", "2026-10-16"];
  answerCapture = async () => Response.json({ note: "2026-11-06", text: "# 2026-11-06\n\n- 00:10 hi\n", backlinks: [] }, { status: 201 });
  await type("hi");
  await press("Enter", input());
  expect(oldButtons().map((b) => b.textContent)).toEqual(["2026-10-02", "2026-10-10", "2026-10-16"]);
  expect(resurfacedGets).toBe(2);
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
