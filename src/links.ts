// The one place the `[[...]]` link rule lives. The server (backlinks) and the UI (rendering) both
// import it, so the rule is never written twice. Keep it free of imports: Vite bundles it into the UI.

/** `[[`, then one or more characters that are not brackets or newlines, then `]]`. */
const LINK = /\[\[([^[\]\r\n]+)\]\]/g;

/** A run of plain text, or a link with its trimmed title. */
export type Segment = { text: string } | { link: string };

/**
 * The text split into plain text and links, in order. A link's title is its inner text, trimmed; a
 * blank title (`[[  ]]`) is not a link and stays text. Text with no links is one text segment, and
 * an empty string is no segments.
 */
export function splitLinks(text: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0; // where the text not yet in a segment starts
  for (const match of text.matchAll(LINK)) {
    const title = match[1]!.trim();
    if (!title) continue; // stays part of the text around it
    if (match.index > last) segments.push({ text: text.slice(last, match.index) });
    segments.push({ link: title });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

/** The titles of every link in the text, in order. */
export function linkTitles(text: string): string[] {
  return splitLinks(text).flatMap((s) => ("link" in s ? [s.link] : []));
}
