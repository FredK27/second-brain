import { useEffect, useMemo, useRef, useState } from "react";
import { type DailyNote, createCapture, isCaptureKey } from "./capture";

// The home screen: today's daily note, and the capture box that `n` focuses.
export function App() {
  const [note, setNote] = useState<DailyNote | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const save = useMemo(() => createCapture({ setText, setNote, setError }), []);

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
          style={{ display: "block", width: "100%", boxSizing: "border-box", fontSize: "1rem", padding: "0.5rem" }}
        />
      </label>
      {error && (
        <p role="alert" style={{ color: "crimson", overflowWrap: "anywhere" }}>
          {error}
        </p>
      )}
    </main>
  );
}
