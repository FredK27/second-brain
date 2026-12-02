import { expect, test } from "bun:test";
import { linkTitles, splitLinks } from "./links";

test("a link mid-line splits the line into text, link, text", () => {
  expect(splitLinks("- 09:07 read [[Some Title]] today")).toEqual([
    { text: "- 09:07 read " },
    { link: "Some Title" },
    { text: " today" },
  ]);
});

test("two links on one line are both links, and their titles are trimmed", () => {
  expect(splitLinks("[[ a ]][[b]]")).toEqual([{ link: "a" }, { link: "b" }]);
  expect(linkTitles("x [[a]] y [[ b c ]]\n[[d]]")).toEqual(["a", "b c", "d"]);
});

test("blank, unclosed, unopened, nested and multi-line brackets are not links", () => {
  for (const text of ["[[ ]]", "[[a", "a]]", "[[a]b]]", "[[a\nb]]", "[[]]"]) {
    expect(splitLinks(text)).toEqual([{ text }]);
    expect(linkTitles(text)).toEqual([]);
  }
});

test("plain text is one text segment, and an empty string is none", () => {
  expect(splitLinks("# 2026-11-05\n\n")).toEqual([{ text: "# 2026-11-05\n\n" }]);
  expect(splitLinks("")).toEqual([]);
});

test("joining the segments gives the text back", () => {
  const text = "# n\n\n- 09:00 [[a]] and [[ b ]] but [[ ]] or [[c\n- [[d]]";
  const joined = splitLinks(text)
    .map((s) => ("link" in s ? `[[${s.link}]]` : s.text))
    .join("");
  // Titles are trimmed, so compare with the trimmed inner text.
  expect(joined).toBe(text.replace("[[ b ]]", "[[b]]"));
});
