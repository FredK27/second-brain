// The one place the search match rule lives. The server (search) and the UI (highlighting the word in
// each result line) both import it, so the line search found and the words it marks never disagree.
// Keep it free of imports: Vite bundles it into the UI.

/** The word a query searches for: the query trimmed, in lowercase. */
export function searchWord(query: string): string {
  return query.trim().toLowerCase();
}

/** Whether `line` contains `word` (from searchWord), ignoring case. */
export function lineContains(line: string, word: string): boolean {
  return line.toLowerCase().includes(word);
}

/** A run of a line: the searched word as written in the line (`match`), or the text between. */
export type MatchSegment = { text: string; match: boolean };

/**
 * `line` split into runs, in order, with each occurrence of `word` (from searchWord) its own `match`
 * run, found ignoring case, left to right without overlapping, and sliced from `line` so it keeps its
 * capitalization. Joining the runs' text gives `line` back. The word is plain text, never a pattern.
 * A line with no occurrence, or an empty word, is one unmatched run; an empty line is no runs. A line
 * whose lowercase has a different length (a few characters, such as `İ`, lowercase to two) is one
 * unmatched run, since positions in its lowercase wouldn't line up with the line.
 */
export function splitMatches(line: string, word: string): MatchSegment[] {
  if (!line) return [];
  const lower = line.toLowerCase();
  if (!word || lower.length !== line.length) return [{ text: line, match: false }];
  const segments: MatchSegment[] = [];
  let from = 0; // where the text not yet in a run starts
  for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, from)) {
    if (at > from) segments.push({ text: line.slice(from, at), match: false });
    segments.push({ text: line.slice(at, at + word.length), match: true });
    from = at + word.length;
  }
  if (from < line.length) segments.push({ text: line.slice(from), match: false });
  return segments;
}
