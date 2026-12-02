import { splitLinks } from "../links";

/** A button that reads as an inline link. */
export const linkButton = {
  font: "inherit",
  fontWeight: "bold",
  padding: 0,
  border: 0,
  background: "none",
  color: "inherit",
  cursor: "pointer",
  textDecoration: "underline",
} as const;

const pre = { whiteSpace: "pre-wrap", fontFamily: "inherit", overflowWrap: "anywhere" } as const;

/** A note's text, with each `[[Title]]` shown as a button named by its title that calls `onLink`. */
export function NoteText({ text, onLink }: { text: string; onLink: (title: string) => void }) {
  return (
    <pre style={pre}>
      {splitLinks(text).map((segment, i) =>
        "link" in segment ? (
          <button key={i} type="button" onClick={() => onLink(segment.link)} style={{ ...linkButton, fontWeight: "inherit" }}>
            {segment.link}
          </button>
        ) : (
          segment.text
        ),
      )}
    </pre>
  );
}
