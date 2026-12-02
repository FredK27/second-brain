import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { App } from "./App";

// Renders the real App in the DOM that bunfig.toml preloads, with a fake server behind fetch,
// and drives it the way the owner does: press n, type, press Enter.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const today = { date: "2026-11-05", text: "# 2026-11-05\n\n" };
const saved = { date: "2026-11-05", text: "# 2026-11-05\n\n- 09:07 hi\n" };

let root: Root;
let container: HTMLElement;
let posts: number;
let answerCapture: () => Promise<Response>;
let answerSearch: (url: string) => Promise<Response>;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  posts = 0;
  globalThis.fetch = (async (url: string) => {
    if (url === "/api/today") return Response.json(today);
    if (url.startsWith("/api/search")) return answerSearch(url);
    posts++;
    return answerCapture();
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

test("typing in Search shows each note containing the word, with its matching lines", async () => {
  answerSearch = async (url) => {
    expect(url).toBe("/api/search?q=cat");
    return Response.json([
      { note: "2026-11-04", lines: ["- 09:30 cat nap", "- 10:00 category"] },
      { note: "2026-11-01", lines: ["- 08:00 fed the cat"] },
    ]);
  };
  await search("cat");
  const results = [...container.querySelectorAll("li")].map((li) => li.textContent);
  expect(results).toEqual(["2026-11-04- 09:30 cat nap- 10:00 category", "2026-11-01- 08:00 fed the cat"]);
  expect(posts).toBe(0);
});

test("a word in no note shows an empty result, not an error", async () => {
  answerSearch = async () => Response.json([]);
  await search(" zebra ");
  expect(container.textContent).toContain("No notes contain “zebra”.");
  expect(alertText()).toBeNull();
});
