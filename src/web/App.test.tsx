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
const realFetch = globalThis.fetch;

beforeEach(async () => {
  posts = 0;
  globalThis.fetch = (async (url: string) => {
    if (url === "/api/today") return Response.json(today);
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
