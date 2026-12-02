import { useEffect, useRef, useState } from "react";
import { type DailyNote, isCaptureKey, submitCapture } from "./capture";

// The home screen: today's daily note, and the capture box that `n` focuses.
export function App() {
  const [note, setNote] = useState<DailyNote | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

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

  async function capture() {
    const result = await submitCapture(text);
    if (!result.ok) {
      setError(result.error); // the typed text stays in the box
      return;
    }
    setNote(result.note); // the server's copy of the note, never one taken before the request
    setText((current) => (current === text ? "" : current)); // keep anything typed while saving
    setError("");
  }

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>{note?.date ?? "Today"}</h1>
      <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{note?.text || "Nothing captured today yet."}</pre>
      <label style={{ display: "block" }}>
        Capture <small>(press n)</small>
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void capture();
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          style={{ display: "block", width: "100%", boxSizing: "border-box", fontSize: "1rem", padding: "0.5rem" }}
        />
      </label>
      {error && (
        <p role="alert" style={{ color: "crimson" }}>
          {error}
        </p>
      )}
    </main>
  );
}
