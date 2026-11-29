// frontend/src/pages/learn/steps.tsx
// The words for a topic's checklist (Read → Find the move → Practice), shared by the topic tabs,
// the Learn hub cards and My progress. Rules live in backend learn_progress.topic_steps.
import type { StepKey, TopicStep } from "./api";

export const STEP_LABEL: Record<StepKey, string> = { read: "Read", find: "Find the move", practice: "Practice" };

/** What finishing the step takes, in one line. */
export function stepGoal(s: TopicStep): string {
  if (s.key === "read") return "Read the ideas and Capablanca's lesson, then tick “I've read this”.";
  if (s.key === "find") return `Find Capablanca's move in all ${s.total} positions.`;
  return `Solve ${s.needed} puzzles, at least ${Math.round((s.accuracy_needed ?? 0.7) * 100)}% on the first try.`;
}

/** Where you are on the step, short enough for a tab. */
export function stepStatus(s: TopicStep): string {
  if (s.key === "read") return s.done ? "Done" : "Not ticked yet";
  if (s.key === "find") return s.done ? `All ${s.total} solved` : `${s.solved} of ${s.total} solved`;
  const n = s.attempts ?? 0, need = s.needed ?? 10, pct = n ? Math.round(((s.solved ?? 0) / n) * 100) : 0;
  if (s.done) return `${pct}% right`;
  if (n < need) return n ? `${n} of ${need} puzzles, ${pct}% right` : `0 of ${need} puzzles`;
  return `${pct}% right, need ${Math.round((s.accuracy_needed ?? 0.7) * 100)}%`;
}

export const stepsDone = (steps: TopicStep[]) => steps.filter(s => s.done).length;
