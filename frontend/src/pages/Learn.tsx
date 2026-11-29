// frontend/src/pages/Learn.tsx
// Learn hub: corpus topics by group (from /api/learn), review queue, openings.
import { useEffect, useState } from "react";
import type { OpeningKey } from "../data/openings";
import { getStatus, getTopics, type LearnStatus, type TopicSummary, type TopicsResponse } from "./learn/api";
import { stepsDone } from "./learn/steps";
import Progress, { StateTag } from "./learn/Progress";
import { Meter, PageHead, SectionHead, Segmented } from "../ui";
import { OpeningDetail, OpeningsHub } from "./learn/Openings";
import ReviewSession from "./learn/ReviewSession";
import TopicLesson from "./learn/TopicLesson";

// Chess glyphs + a few symbols the UI font is known to have (others render as empty boxes)
const ICONS: Record<string, string> = {
  knights: "♞", bishops: "♝", rooks: "♜", pawns: "♟", queens: "♛", kings: "♚",
  forks: "♘", "pins-and-skewers": "♗", "discovered-attacks": "◎", "hanging-and-trapped-pieces": "⚠",
  "removing-the-defender": "♜", "clearance-and-interference": "♖", "sacrifices-and-king-attacks": "♛",
  "mating-patterns": "#", calculation: "♞", "basic-mates": "♔", "pawn-endings": "♙", "rook-endings": "♖",
  "minor-piece-endings": "♗", "queen-endings": "♕", "opening-principles": "♙", "initiative-and-planning": "♕",
  "pawn-structure": "♟",
};

function TopicCard({ icon, title, description, footer, onClick }: {
  icon: string; title: string; description: string; footer?: React.ReactNode; onClick: () => void;
}) {
  return (
    <button className="topic-card" onClick={onClick}>
      <span className="topic-icon" aria-hidden>{icon}</span>
      <span className="topic-title">{title}</span>
      <span className="topic-desc">{description}</span>
      {footer && <span className="topic-foot">{footer}</span>}
    </button>
  );
}

function CardFooter({ topic }: { topic: TopicSummary }) {
  const passed = topic.status === "passed";
  return (
    <>
      <StateTag state={topic.status} />
      <span className="row xsmall muted" style={{ gap: 8, flexWrap: "nowrap" }}>
        <span style={{ width: 64 }}><Meter value={topic.progress} tone={passed ? "var(--win)" : undefined} /></span>
        {stepsDone(topic.steps)} of {topic.steps.length} steps
      </span>
    </>
  );
}

/** How far through the course you are, and the one topic to carry on with. */
function CourseProgress({ data, onOpen }: { data: TopicsResponse; onOpen: (slug: string) => void }) {
  const topics = data.groups.flatMap(g => g.topics);
  const started = topics.find(t => t.status === "practicing" || t.status === "studied");
  const next = started ?? topics.find(t => t.status === "new");
  const pct = data.total ? data.passed / data.total : 0;
  return (
    <div className="panel course-progress">
      <div style={{ flex: 1, minWidth: 220 }}>
        <div className="row between" style={{ alignItems: "baseline" }}>
          <span><b className="course-count">{data.passed}</b> <span className="muted">of {data.total} topics passed</span></span>
          <span className="small muted mono">{Math.round(pct * 100)}%</span>
        </div>
        <div className="meter" style={{ height: 8, marginTop: 8 }}><i style={{ width: `${pct * 100}%` }} /></div>
        <p className="xsmall muted" style={{ marginTop: 8 }}>A topic is passed when you've read it, found all of Capablanca's moves, and solved 10 puzzles with 70% right.</p>
      </div>
      {next
        ? <button className="primary lg" onClick={() => onOpen(next.slug)}>{started ? "Continue" : "Start"}: {next.title}</button>
        : <span className="tag win">✓ Every topic passed</span>}
    </div>
  );
}

type View =
  | { kind: "hub" }
  | { kind: "progress" }
  | { kind: "topic"; slug: string }
  | { kind: "review" }
  | { kind: "openings"; key: OpeningKey | null };

export default function Learn() {
  const [view, setView] = useState<View>({ kind: "hub" });
  const [data, setData] = useState<TopicsResponse | null>(null);
  const [status, setStatus] = useState<LearnStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const listing = view.kind === "hub" || view.kind === "progress";
  useEffect(() => {
    if (!listing) return;
    Promise.all([getTopics(), getStatus()])
      .then(([d, st]) => { setData(d); setStatus(st); setError(null); })
      .catch(() => setError("Couldn't reach the server. Check your connection and reload."));
  }, [listing]);

  const toHub = () => setView({ kind: "hub" });

  if (view.kind === "topic")
    return <TopicLesson key={view.slug} slug={view.slug} onBack={toHub} onOpenTopic={slug => { setView({ kind: "topic", slug }); window.scrollTo({ top: 0 }); }} />;
  if (view.kind === "review") return <ReviewSession onBack={toHub} />;
  if (view.kind === "openings" && !view.key)
    return <OpeningsHub onSelect={k => setView({ kind: "openings", key: k })} onBack={toHub} />;
  if (view.kind === "openings" && view.key)
    return <OpeningDetail openingKey={view.key} onBack={() => setView({ kind: "openings", key: null })} />;

  const openTopic = (slug: string) => setView({ kind: "topic", slug });
  const due = data?.reviews_due ?? 0;

  return (
    <div>
      <PageHead
        title="Learn"
        lead="Each topic: read the ideas and Capablanca's lesson, find his moves on the board, then solve real puzzles at your level."
        actions={data && (due
          ? <button className="primary lg" onClick={() => setView({ kind: "review" })}>Review {due} position{due === 1 ? "" : "s"}</button>
          : <span className="small muted">Nothing to review today</span>)}
      />
      <div className="row between" style={{ marginBottom: 8 }}>
        <Segmented<"hub" | "progress"> label="Learn view" value={view.kind === "progress" ? "progress" : "hub"}
          onChange={k => setView({ kind: k })}
          options={[{ value: "hub", label: "Topics" }, { value: "progress", label: "My progress" }]} />
        {data && <span className="small muted">Puzzle rating <b style={{ color: "var(--accent)", fontWeight: 600 }}>{Math.round(data.rating)}</b></span>}
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {view.kind === "hub" && data && <CourseProgress data={data} onOpen={openTopic} />}
      {!data && !error && <p className="muted">Loading topics…</p>}

      {view.kind === "progress" && status && <div style={{ marginTop: 24 }}><Progress status={status} onOpen={openTopic} /></div>}

      {view.kind === "hub" && data && data.groups.map(g => (
        <section key={g.group}>
          <SectionHead title={g.group} aside={(() => {
            const passed = g.topics.filter(t => t.status === "passed").length;
            return passed ? `${passed} of ${g.topics.length} passed` : undefined;
          })()} />
          <div className="topic-grid">
            {g.topics.map(t => (
              <TopicCard key={t.slug} icon={ICONS[t.slug] ?? "♟"} title={t.title} description={t.summary}
                footer={<CardFooter topic={t} />} onClick={() => openTopic(t.slug)} />
            ))}
            {g.group === "Strategy" && (
              <TopicCard icon="♙" title="Openings" description="18 openings and 58 lines: Italian, Spanish, Sicilian, French, Caro-Kann, Queen's Gambit and more."
                onClick={() => setView({ kind: "openings", key: null })} />
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
