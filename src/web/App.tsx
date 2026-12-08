import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { searchWord, splitMatches } from "../match";
import { type NoteFile, createCapture, isCaptureKey } from "./capture";
import { everyLocalMidnight } from "./day";
import { type HabitView, createHabit, habitLine } from "./habit";
import { NoteText, linkButton } from "./NoteText";
import { type OpenView, createOpen, withoutHeading } from "./open";
import { type ResurfaceView, createResurface, resurfaceMessage } from "./resurface";
import { type SearchView, countMessage, createSearch, unreadableMessage } from "./search";

const alertStyle = { color: "crimson", overflowWrap: "anywhere" } as const;
const box = { display: "block", width: "100%", boxSizing: "border-box", fontSize: "1rem", padding: "0.5rem" } as const;

// The home screen: today's daily note, the capture box that `n` focuses (it writes into the opened
// note when one is open), the day's old notes, search, and the note opened from an old note, a
// search result, a `[[link]]` or a backlink.
export function App() {
  // Today's note as /api/today answers it, with `unreadable` naming it when its file couldn't be read.
  const [today, setToday] = useState<(NoteFile & { unreadable?: string[] }) | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState<OpenView | null>(null);
  const save = useMemo(() => createCapture({ setText, setToday, setOpened, setError }), []);
  // With a note open, a capture goes into it; otherwise into today's daily note.
  const into = opened?.ok ? opened.note.note : undefined;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SearchView | null>(null);
  // flushSync renders an added page before Show more moves focus into it.
  const { search, more } = useMemo(() => createSearch((update) => flushSync(() => setFound(update))), []);
  // Today's capture count and the streak, asked for again after each capture, at local midnight and when the page is looked at.
  const [habit, setHabit] = useState<HabitView | null>(null);
  const refreshHabit = useMemo(() => createHabit(setHabit), []);
  const [old, setOld] = useState<ResurfaceView | null>(null);
  const refreshOld = useMemo(() => createResurface(setOld), []);
  const openedBox = useRef<HTMLDivElement>(null);
  // Each answer to an open moves focus to the note (or why it failed), which scrolls it into view:
  // it renders above the results, so a result clicked far down the list would otherwise seem to do
  // nothing. Only an open moves focus: a capture into the open note leaves it in the capture box.
  const { open, follow } = useMemo(
    () =>
      createOpen((view) => {
        flushSync(() => setOpened(view)); // render the panel, so there is something to focus
        openedBox.current?.focus();
      }),
    [],
  );
  const searchBox = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);

  // Closing a note returns focus to the result that opened it, or to the search box when that result
  // is no longer listed, so the keyboard picks up where the owner left off.
  const close = (id: string) => {
    const opener = [...(results.current?.querySelectorAll("button") ?? [])].find((b) => b.textContent === id);
    (opener ?? searchBox.current)?.focus();
    setOpened(null);
  };

  // Show more adds the next page and moves focus to its first result, where the keyboard reads on.
  // When it fails, focus stays on Show more, so pressing it again retries.
  const showMore = async (view: SearchView & { ok: true }) => {
    const shown = view.hits.length;
    if (!(await more(view))) return;
    (results.current?.querySelectorAll(":scope > li > button")[shown] as HTMLElement | undefined)?.focus();
  };

  // Today's note loads on first render and again whenever the page checks for a new day (below).
  const refreshToday = useMemo(
    () => () =>
      fetch("/api/today")
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status} ${res.statusText}`))))
        .then((answer: NoteFile & { unreadable?: string[] }) => setToday(answer))
        .catch((err: Error) => setError(`Could not load today's note: ${err.message}`)),
    [],
  );
  useEffect(() => {
    void refreshToday();
  }, [refreshToday]);


  // A capture into the open note is the only thing that changes its text while it stays open: then
  // the new last line is scrolled into view. Scrolling never moves focus, so it stays in the capture box.
  const shown = useRef<{ note: string; text: string } | null>(null);
  useLayoutEffect(() => {
    const note = opened?.ok ? { note: opened.note.note, text: opened.note.text } : null;
    if (note && shown.current?.note === note.note && shown.current.text !== note.text) {
      openedBox.current?.querySelector("pre")?.scrollIntoView({ block: "end" });
    }
    shown.current = note;
  }, [opened]);

  // The day's old notes load on first render, and again when today's note rolls over to a new date.
  useEffect(() => {
    void refreshOld();
  }, [refreshOld, today?.note]);

  useEffect(() => {
    void refreshHabit();
  }, [refreshHabit]);

  // A page left open overnight shows the new day's note, old notes and count at local midnight, and
  // the next time it is looked at (which also catches up a machine that slept through midnight).
  useEffect(() => {
    const onUse = () => {
      void refreshToday();
      void refreshOld();
      void refreshHabit();
    };
    const stop = everyLocalMidnight(onUse);
    window.addEventListener("focus", onUse);
    document.addEventListener("visibilitychange", onUse);
    return () => {
      stop();
      window.removeEventListener("focus", onUse);
      document.removeEventListener("visibilitychange", onUse);
    };
  }, [refreshToday, refreshOld, refreshHabit]);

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
      <NoteText text={today?.text ?? ""} onLink={(title) => void follow(title)} />
      {unreadableMessage(today?.unreadable ?? []) && (
        <p role="status" style={{ overflowWrap: "anywhere" }}>
          {unreadableMessage(today?.unreadable ?? [])}
        </p>
      )}
      <label style={{ display: "block", overflowWrap: "anywhere" }}>
        {into === undefined ? "Capture" : `Capture into ${into}`} <small>(press n)</small>
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save(text, into).then(refreshHabit);
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          style={box}
        />
      </label>
      {habit?.ok && <p aria-label="Capture habit">{habitLine(habit.today, habit.streak)}</p>}
      {habit && !habit.ok && (
        <p role="status" style={alertStyle}>
          {habit.error}
        </p>
      )}
      {error && (
        <p role="alert" style={alertStyle}>
          {error}
        </p>
      )}
      <section aria-label="Old notes" style={{ marginTop: "1rem" }}>
        <h2>From your notes</h2>
        {old && !old.ok && (
          <p role="alert" style={alertStyle}>
            {old.error}
          </p>
        )}
        {old?.ok && (
          <>
            <ul style={{ listStyle: "none", padding: 0 }}>
              {old.notes.map((id) => (
                <li key={id} style={{ marginTop: "0.5rem" }}>
                  <button type="button" onClick={() => void open(id)} style={{ ...linkButton, overflowWrap: "anywhere" }}>
                    {id}
                  </button>
                </li>
              ))}
            </ul>
            {resurfaceMessage(old.notes.length) && <p>{resurfaceMessage(old.notes.length)}</p>}
            {unreadableMessage(old.unreadable) && (
              <p role="status" style={{ overflowWrap: "anywhere" }}>
                {unreadableMessage(old.unreadable)}
              </p>
            )}
          </>
        )}
      </section>
      <label style={{ display: "block", marginTop: "1rem" }}>
        Search
        <input
          ref={searchBox}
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
      {opened && (
        <div ref={openedBox} tabIndex={-1} style={{ marginTop: "1rem" }}>
          {opened.ok ? (
            <article aria-label="Opened note">
              <h2 style={{ overflowWrap: "anywhere" }}>{opened.note.note}</h2>
              <NoteText text={withoutHeading(opened.note.text, opened.note.note)} onLink={(title) => void follow(title)} />
              <section aria-label="Backlinks" style={{ overflowWrap: "anywhere" }}>
                <h3>Backlinks</h3>
                {opened.note.backlinks.length ? (
                  <ul style={{ listStyle: "none", padding: 0 }}>
                    {opened.note.backlinks.map((id) => (
                      <li key={id}>
                        <button type="button" onClick={() => void open(id)} style={linkButton}>
                          {id}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No notes link here.</p>
                )}
                {unreadableMessage(opened.note.unreadable) && <p role="status">{unreadableMessage(opened.note.unreadable)}</p>}
              </section>
              <button type="button" onClick={() => close(opened.note.note)}>
                Close
              </button>
            </article>
          ) : (
            <p role="alert" style={alertStyle}>
              {opened.error}
            </p>
          )}
        </div>
      )}
      {found && !found.ok && (
        <p role="alert" style={alertStyle}>
          {found.error}
        </p>
      )}
      {found?.ok && unreadableMessage(found.unreadable) && (
        <p role="status" style={{ overflowWrap: "anywhere" }}>
          {unreadableMessage(found.unreadable)}
        </p>
      )}
      {found?.ok && <p style={{ overflowWrap: "anywhere" }}>{countMessage(found.total, found.query)}</p>}
      {found?.ok && found.hits.length > 0 && (
        <ul ref={results} aria-label="Search results" style={{ listStyle: "none", padding: 0 }}>
          {found.hits.map((hit) => (
            <li key={hit.note} style={{ marginTop: "0.75rem" }}>
              <button type="button" onClick={() => void open(hit.note)} style={{ ...linkButton, overflowWrap: "anywhere" }}>
                {hit.note}
              </button>
              {hit.lines.map((line, i) => (
                <div key={i} style={{ overflowWrap: "anywhere" }}>
                  {splitMatches(line, searchWord(found.query)).map((s, j) =>
                    s.match ? <mark key={j}>{s.text}</mark> : s.text,
                  )}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      {found?.ok && found.moreError && (
        <p role="alert" style={alertStyle}>
          {found.moreError}
        </p>
      )}
      {/* Outside the results list: Close finds the result that opened a note by its text in that list. */}
      {found?.ok && found.more && (
        <button type="button" onClick={() => void showMore(found)}>
          Show more
        </button>
      )}
    </main>
  );
}
