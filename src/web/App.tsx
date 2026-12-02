import { useEffect, useMemo, useRef, useState } from "react";
import { type DailyNote, createCapture, isCaptureKey } from "./capture";
import { type SearchView, createSearch } from "./search";

const box = { display: "block", width: "100%", boxSizing: "border-box", fontSize: "1rem", padding: "0.5rem" } as const;

// The home screen: today's daily note, the capture box that `n` focuses, and search.
export function App() {
  const [note, setNote] = useState<DailyNote | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const save = useMemo(() => createCapture({ setText, setNote, setError }), []);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SearchView | null>(null);
  const search = useMemo(() => createSearch(setFound), []);

  useEffect(() => {
    fetch("/api/today")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status} ${res.statusText}`))))
      .then((today: DailyNote) => setNote(today))
      .catch((err: Error) => setError(`Could not load today's note: ${err.message}`));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isCaptureKey(e)) return;
      e.preventDefault(); // otherwise the `n` is typed into the box it focuses
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "2rem auto", padding: "0 1rem" }}>
      <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{note?.text}</pre>
      <label style={{ display: "block" }}>
        Capture <small>(press n)</small>
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save(text);
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          style={box}
        />
      </label>
      {error && (
        <p role="alert" style={{ color: "crimson", overflowWrap: "anywhere" }}>
          {error}
        </p>
      )}
      <label style={{ display: "block", marginTop: "1rem" }}>
        Search
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            void search(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          style={box}
        />
      </label>
      {found && !found.ok && (
        <p role="alert" style={{ color: "crimson", overflowWrap: "anywhere" }}>
          {found.error}
        </p>
      )}
      {found?.ok && found.hits.length === 0 && <p>No notes contain “{found.query.trim()}”.</p>}
      {found?.ok && found.hits.length > 0 && (
        <ul aria-label="Search results" style={{ listStyle: "none", padding: 0 }}>
          {found.hits.map((hit) => (
            <li key={hit.note} style={{ marginTop: "0.75rem" }}>
              <strong>{hit.note}</strong>
              {hit.lines.map((line, i) => (
                <div key={i} style={{ overflowWrap: "anywhere" }}>
                  {line}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
