import { expect, test } from "bun:test";
import { lineContains, searchWord, splitMatches } from "./match";

const joined = (line: string, word: string) => splitMatches(line, word).map((s) => s.text).join("");

test("every occurrence of the word in a line is its own match, in order", () => {
  const line = "- 09:14 Plant the garden before the garden show";
  expect(splitMatches(line, "garden")).toEqual([
    { text: "- 09:14 Plant the ", match: false },
    { text: "garden", match: true },
    { text: " before the ", match: false },
    { text: "garden", match: true },
    { text: " show", match: false },
  ]);
  expect(joined(line, "garden")).toBe(line);
});

test("matching ignores case and keeps the line's capitalization", () => {
  expect(splitMatches("Garden and GARDEN", "garden")).toEqual([
    { text: "Garden", match: true },
    { text: " and ", match: false },
    { text: "GARDEN", match: true },
  ]);
});

test("characters that mean something to a regular expression or to HTML are plain text", () => {
  expect(splitMatches("learn c++ now", "c++")).toEqual([
    { text: "learn ", match: false },
    { text: "c++", match: true },
    { text: " now", match: false },
  ]);
  expect(splitMatches("x (draft) y", "(draft)")[1]).toEqual({ text: "(draft)", match: true });
  expect(splitMatches("A.B", "a.b")).toEqual([{ text: "A.B", match: true }]);
  expect(splitMatches("axb", "a.b")).toEqual([{ text: "axb", match: false }]);
  expect(splitMatches("a <b>bold</b>", "<b>")[1]).toEqual({ text: "<b>", match: true });
  expect(splitMatches("see [[x]]", "[[")[1]).toEqual({ text: "[[", match: true });
});

test("a word inside a link splits the link's text around it", () => {
  expect(splitMatches("read [[Garden]]", "garden")).toEqual([
    { text: "read [[", match: false },
    { text: "Garden", match: true },
    { text: "]]", match: false },
  ]);
});

test("occurrences don't overlap", () => {
  expect(splitMatches("aaa", "aa")).toEqual([
    { text: "aa", match: true },
    { text: "a", match: false },
  ]);
});

test("no occurrence or an empty word is one unmatched run; an empty line is none", () => {
  expect(splitMatches("cat nap", "dog")).toEqual([{ text: "cat nap", match: false }]);
  expect(splitMatches("cat nap", "")).toEqual([{ text: "cat nap", match: false }]);
  expect(splitMatches("", "cat")).toEqual([]);
});

test("a line whose lowercase changes length is shown unmatched, not marked in the wrong place", () => {
  expect("İ garden".toLowerCase().length).not.toBe("İ garden".length);
  expect(splitMatches("İ garden", "garden")).toEqual([{ text: "İ garden", match: false }]);
});

test("the searched word is the query trimmed, in lowercase, and a line contains it ignoring case", () => {
  expect(searchWord(" GaRden ")).toBe("garden");
  expect(lineContains("Plant the GARDEN", "garden")).toBe(true);
  expect(lineContains("Plant the gard", "garden")).toBe(false);
});
