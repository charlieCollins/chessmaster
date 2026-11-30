// frontend/src/pages/learn/TopicLesson.tsx
// One topic: Read (ideas + Capablanca) → Find the move (his diagrams) → Practice (Lichess puzzles).
// The step tabs are the topic's checklist: each shows what's left, and passing needs every step.
import { useCallback, useEffect, useRef, useState } from "react";
import { getPuzzles, getTopic, getTopics, judge, postAttempt, setRead,
  type Puzzle, type StepKey, type TopicDetail, type TopicSummary } from "./api";
import { STEP_LABEL, stepGoal, stepStatus, stepsDone } from "./steps";
import { PageHead } from "../../ui";
import BookText from "./BookText";
import { PIECE_LESSONS } from "./lessonMap";
import SolveBoard, { type SolveResult } from "./SolveBoard";
import { drillToLine, lichessToLine } from "./solveLine";

type Step = StepKey;
const VISITED_KEY = "learn.visited.";

function visitedBefore(slug: string): boolean {
  try { return localStorage.getItem(VISITED_KEY + slug) === "1"; } catch { return false; }
}

function markVisited(slug: string): void {
  try { localStorage.setItem(VISITED_KEY + slug, "1"); } catch { /* storage unavailable */ }
}

function StepTabs({ summary, steps, step, onStep }: {
  summary: TopicSummary | null; steps: Step[]; step: Step; onStep: (s: Step) => void;
}) {
  const info = new Map(summary?.steps.map(x => [x.key, x]) ?? []);
  return (
    <div className="step-tabs" role="tablist" aria-label="Steps to pass this topic"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => {
        const st = info.get(s);
        return (
          <button key={s} role="tab" aria-selected={step === s} onClick={() => onStep(s)} title={st ? stepGoal(st) : undefined}
            className={st?.done ? "done" : undefined}>
            <span className="step-no" aria-hidden>{st?.done ? "✓" : i + 1}</span>
            <span className="step-text">
              <span className="step-name">{STEP_LABEL[s]}</span>
              {st && <span className="step-sub">{stepStatus(st)}</span>}
            </span>
            {st && <span className="step-meter" aria-hidden><i style={{ width: `${Math.round(st.progress * 100)}%` }} /></span>}
          </button>
        );
      })}
    </div>
  );
}

/** "I've read this": the Read step is done when you say so. */
function ReadCheck({ checked, onChange, big }: { checked: boolean; onChange: (v: boolean) => void; big?: boolean }) {
  return (
    <label className={`read-check${checked ? " on" : ""}${big ? " big" : ""}`}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>I've read this</span>
    </label>
  );
}

/** Back to the Learn hub; the same control on every Learn sub-page. */
export function BackLink({ onClick, label = "Learn" }: { onClick: () => void; label?: string }) {
  return <button className="quiet sm back-link" onClick={onClick}>‹ {label}</button>;
}

function Read({ topic, onOpenLesson, onOpenTopic, read, onRead, next, passed }: {
  topic: TopicDetail; onOpenLesson: () => void; onOpenTopic: (slug: string) => void; read: boolean | null; onRead: (v: boolean) => void;
  next: { label: string; go: () => void } | null;    // the first step still to do after reading
  passed: boolean;
}) {
  return (
    <div className="stack lg">
      {read !== null && (
        <div className="row between" style={{ gap: 12 }}>
          <span className="small muted">{read ? "You've marked this as read." : "Read it through, then tick the box. That's step 1 of passing this topic."}</span>
          <ReadCheck checked={read} onChange={onRead} />
        </div>
      )}
      {topic.ideas.length > 0 && (
        <section>
          <h2 style={{ fontSize: 21, marginBottom: 10 }}>Key ideas</h2>
          <ul className="stack sm" style={{ paddingLeft: 20, maxWidth: "70ch" }}>
            {topic.ideas.map((idea, i) => <li key={i}>{idea}</li>)}
          </ul>
        </section>
      )}
      {topic.piece_lesson && (
        <div>
          <button onClick={onOpenLesson}>Open the {topic.title.toLowerCase()} lesson cards</button>
        </div>
      )}
      {topic.drill_tip && (
        <section>
          <h2 style={{ fontSize: 21, marginBottom: 8 }}>How to practice</h2>
          <p className="muted">{topic.drill_tip}</p>
        </section>
      )}
      {topic.sections.map(s => (
        <section key={`${s.book_title}-${s.section}`}>
          <div className="small muted" style={{ marginBottom: 4 }}>From <i>{s.book_title}</i> by {s.author}</div>
          <h2 style={{ fontSize: 21, marginBottom: 14 }}>{s.section}. {s.title}</h2>
          <BookText blocks={s.blocks} diagrams={topic.diagrams} onOpenTopic={onOpenTopic} />
        </section>
      ))}
      {read !== null && (
        <div className="panel row between" style={{ gap: 16 }}>
          <div>
            <h3>{read ? "Reading done" : "Finished reading?"}</h3>
            <p className="small muted">{!read ? "Tick the box to complete this step."
              : passed ? "Every step of this topic is done."
              : next ? `Next: ${next.label}.` : "Nothing else to do here."}</p>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <ReadCheck checked={read} onChange={onRead} big />
            {read && !passed && next && <button className="primary" onClick={next.go}>Go to {next.label}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function FindTheMove({ topic, onAttempt }: { topic: TopicDetail; onAttempt: () => void }) {
  const [i, setI] = useState(0);
  const [round, setRound] = useState(0);              // bump to re-try the same drill
  const drill = topic.drills[i];
  const onResult = (r: SolveResult) => {
    postAttempt({ kind: "book", ref: drill.ref, topic: topic.slug, context: "lesson", ...r }).then(onAttempt).catch(() => {});
  };
  return (
    <div>
      <div className="row small muted" style={{ marginBottom: 14 }}>
        <b style={{ color: "var(--text)", fontWeight: 600 }}>Position {i + 1} of {topic.drills.length}</b>
        <span>{drill.book_title}, section {drill.section_title}, diagram {drill.fig.slice(3)}</span>
        <button className="quiet sm" onClick={() => setRound(round + 1)}>Start over</button>
      </div>
      <SolveBoard
        key={`${drill.ref}-${round}`}
        line={drillToLine(drill)}
        judge={(fen, uci, expected) => judge(fen, uci, expected).then(r => r.accepted)}
        onResult={onResult}
        onNext={() => { setI((i + 1) % topic.drills.length); setRound(0); }}
        nextLabel={i + 1 < topic.drills.length ? "Next drill" : "Back to the first drill"}
        prompt={`Find ${drill.fen.split(" ")[1] === "b" ? "Black" : "White"}'s move, as Capablanca played it`}
      />
    </div>
  );
}

function Practice({ topic, onAttempt }: { topic: TopicDetail; onAttempt: () => void }) {
  const [puzzles, setPuzzles] = useState<Puzzle[] | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [i, setI] = useState(0);
  const [results, setResults] = useState<boolean[]>([]);
  const [delta, setDelta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [set, setSet] = useState(0);                 // bump to fetch the next set
  useEffect(() => {
    let live = true;
    getPuzzles(topic.slug, 10)
      .then(d => { if (live) { setPuzzles(d.puzzles); setRating(d.rating); } })
      .catch(e => { if (live) setError(String(e.message ?? e)); });
    return () => { live = false; };
  }, [topic.slug, set]);
  const load = () => {
    setPuzzles(null); setI(0); setResults([]); setDelta(null); setError(null); setSet(n => n + 1);
  };

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!puzzles) return <p className="muted">Loading puzzles…</p>;
  if (puzzles.length === 0) return <p className="muted">You've seen every puzzle near your rating in this topic. Try another topic.</p>;

  if (i >= puzzles.length) {
    const solved = results.filter(Boolean).length;
    return (
      <div className="panel stack" style={{ alignItems: "flex-start", maxWidth: 520 }}>
        <h2>{solved} of {puzzles.length} solved first try</h2>
        <p className="muted">
          Your puzzle rating is {rating !== null ? Math.round(rating) : "–"}. The ones you missed come back in your reviews.
        </p>
        <button className="primary" onClick={load}>Next 10 puzzles</button>
      </div>
    );
  }

  const p = puzzles[i];
  const onResult = (r: SolveResult) => {
    setResults(rs => [...rs, r.solved && !r.revealed]);
    postAttempt({ kind: "puzzle", ref: p.id, topic: topic.slug, context: "lesson", puzzle_rating: p.rating, ...r })
      .then(a => {
        if (a.rated && a.rating_before !== null && a.rating_after !== null) {
          const d = Math.round(a.rating_after - a.rating_before);
          setDelta(`${Math.round(a.rating_before)} → ${Math.round(a.rating_after)} (${d >= 0 ? "+" : ""}${d})`);
          setRating(a.rating_after);
        }
        onAttempt();
      })
      .catch(() => {});
  };
  return (
    <div>
      <div className="row small muted" style={{ marginBottom: 14, gap: "4px 18px" }}>
        <b style={{ color: "var(--text)", fontWeight: 600 }}>Puzzle {i + 1} of {puzzles.length}</b>
        <span>Puzzle rated {p.rating}</span>
        <span>Your rating {rating !== null ? Math.round(rating) : "–"}{delta ? `, last change ${delta}` : ""}</span>
      </div>
      <SolveBoard key={p.id} line={lichessToLine(p)} onResult={onResult}
        onNext={() => setI(i + 1)} nextLabel={i + 1 < puzzles.length ? "Next puzzle" : "Finish set"} />
    </div>
  );
}

export default function TopicLesson({ slug, onBack, onOpenTopic }: {
  slug: string; onBack: () => void; onOpenTopic: (slug: string) => void;
}) {
  const [topic, setTopic] = useState<TopicDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("read");
  const [lesson, setLesson] = useState(false);
  const [all, setAll] = useState<TopicSummary[]>([]);         // every topic's checklist, in course order
  const [celebrate, setCelebrate] = useState(false);
  const lastStatus = useRef<string | null>(null);

  const summary = all.find(t => t.slug === slug) ?? null;
  const refresh = useCallback(() => getTopics().then(d => {
    const topics = d.groups.flatMap(g => g.topics);
    const me = topics.find(t => t.slug === slug);
    // Finishing the last step during this visit gets a moment of its own
    if (me && lastStatus.current !== null && lastStatus.current !== "passed" && me.status === "passed") setCelebrate(true);
    lastStatus.current = me?.status ?? null;
    setAll(topics);
    return me;
  }), [slug]);

  const [visited] = useState(() => visitedBefore(slug));   // read once, before this visit is recorded
  useEffect(() => {
    markVisited(slug);
    Promise.all([getTopic(slug), refresh().catch(() => undefined)])
      .then(([t, me]) => {
        setTopic(t);
        // Coming back: open the first step that isn't done yet
        if (visited && me) setStep(me.steps.find(x => !x.done)?.key ?? me.steps[me.steps.length - 1].key);
      })
      .catch(e => setError(String(e.message ?? e)));
  }, [slug, visited, refresh]);

  const onRead = (v: boolean) => {
    // Show the tick at once; the server's answer follows
    setAll(ts => ts.map(t => t.slug !== slug ? t : { ...t, steps: t.steps.map(x => x.key === "read" ? { ...x, done: v, progress: v ? 1 : 0 } : x) }));
    setRead(slug, v).then(refresh).catch(() => refresh());
  };

  if (lesson && PIECE_LESSONS[slug]) {
    const Lesson = PIECE_LESSONS[slug];
    return <Lesson onBack={() => setLesson(false)} />;
  }

  const steps: Step[] = ["read"];
  if (topic?.drills.length) steps.push("find");
  if (topic?.themes.length) steps.push("practice");
  // After reading: the first other step that isn't done
  const nextStep = summary?.steps.find(x => x.key !== "read" && !x.done)?.key ?? null;
  const done = summary ? stepsDone(summary.steps) : 0;
  const passed = summary?.status === "passed";
  // The next topic in the course that isn't passed yet
  const here = all.findIndex(t => t.slug === slug);
  const next = [...all.slice(here + 1), ...all.slice(0, Math.max(here, 0))].find(t => t.status !== "passed") ?? null;

  return (
    <div>
      <BackLink onClick={onBack} />
      <PageHead title={topic?.title ?? "Loading…"} lead={topic?.summary}
        actions={passed && !celebrate ? <span className="tag win">✓ Passed</span> : undefined} />
      {error && <p className="error" role="alert">{error}</p>}

      {celebrate && (
        <div className="panel celebrate" role="status">
          <span className="celebrate-mark" aria-hidden>✓</span>
          <div style={{ flex: 1, minWidth: 200 }}>
            <h2>Topic passed</h2>
            <p className="muted">Every step of {topic?.title ?? "this topic"} is done.</p>
          </div>
          <div className="btn-row">
            {next && <button className="primary" onClick={() => onOpenTopic(next.slug)}>Next topic: {next.title}</button>}
            <button onClick={onBack}>Back to Learn</button>
          </div>
        </div>
      )}

      {topic && (
        <>
          {summary && (
            <div className="topic-progress">
              <div className="row between small">
                <span>{passed
                  ? <b style={{ color: "var(--win)" }}>Passed. Every step is done.</b>
                  : <><b>{done} of {summary.steps.length} steps done.</b> <span className="muted">Finish them all to pass this topic.</span></>}</span>
                <span className="mono muted">{Math.round(summary.progress * 100)}%</span>
              </div>
              <div className="meter" style={{ height: 8, marginTop: 8 }}>
                <i style={{ width: `${Math.round(summary.progress * 100)}%`, background: passed ? "var(--win)" : undefined }} />
              </div>
            </div>
          )}
          <StepTabs summary={summary} steps={steps} step={step} onStep={setStep} />
          {step === "read" && <Read topic={topic} onOpenLesson={() => setLesson(true)} onOpenTopic={onOpenTopic}
            read={summary ? !!summary.steps.find(x => x.key === "read")?.done : null} onRead={onRead}
            passed={passed}
            next={nextStep ? { label: STEP_LABEL[nextStep], go: () => { setStep(nextStep); window.scrollTo({ top: 0 }); } } : null} />}
          {step === "find" && <FindTheMove topic={topic} onAttempt={refresh} />}
          {step === "practice" && (topic.puzzles_available
            ? <Practice topic={topic} onAttempt={refresh} />
            : <p className="muted">The puzzle database isn't installed on this server yet.</p>)}
        </>
      )}
    </div>
  );
}
