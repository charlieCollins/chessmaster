// frontend/src/components/MoveExplainer.tsx
// "Why was this a mistake?" — a dialog for one move in Review: the reason in plain words, and a small
// board that steps through Stockfish's line after the move played, or after the better move.
// Data: GET /api/game/{id}/explain/{ply} (backend/explain.py), ~1s the first time, cached after.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Chessboard } from "react-chessboard";
import { Chess } from "chess.js";
import { API } from "../config";
import { useBoardTheme } from "../themes";
import { Segmented, StepIcon } from "../ui";

interface LineData { uci: string[]; san: string[] }
export interface Explanation {
  ply: number; classification: string | null;
  kind: "allows_mate" | "missed_mate" | "loses_material" | "missed_material" | "positional";
  headline: string; details: string[];
  san: string; best_san: string; yours: boolean; mover: "white" | "black";
  win_before: number; win_after: number; close_call: boolean;
  fen_before: string; played_line: LineData; best_line: LineData;
}

const QUALITY: Record<string, { name: string; color: string; glyph: string }> = {
  inaccuracy: { name: "Inaccuracy", color: "var(--inaccuracy)", glyph: "?!" },
  mistake:    { name: "Mistake",    color: "var(--mistake)",    glyph: "?" },
  blunder:    { name: "Blunder",    color: "var(--blunder)",    glyph: "??" },
  good:       { name: "Good move",  color: "var(--good)",       glyph: "" },
  best:       { name: "Best move",  color: "var(--best)",       glyph: "" },
};

const moveNo = (ply: number) => `${Math.ceil(ply / 2)}${ply % 2 === 1 ? "." : "…"}`;

/** FEN after the first `n` moves of `line` from `fen`. */
function fenAfter(fen: string, line: string[], n: number): string {
  const g = new Chess(fen);
  for (const u of line.slice(0, n)) g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  return g.fen();
}

export default function MoveExplainer({ gameId, ply, orientation, onClose }: {
  gameId: number; ply: number; orientation: "white" | "black"; onClose: () => void;
}) {
  const boardTheme = useBoardTheme();
  const [data, setData] = useState<Explanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setWhich] = useState<"played" | "best" | null>(null);
  const [step, setStep] = useState(1);   // moves of the line shown on the board (1 = just the move itself)
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef<Element | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API}/api/game/${gameId}/explain/${ply}`)
      .then(async r => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? "Couldn't explain this move.");
        return r.json() as Promise<Explanation>;
      })
      .then(d => { if (!cancelled) setData(d); })
      .catch(e => { if (!cancelled) setError(String(e.message ?? e)); });
    return () => { cancelled = true; };
  }, [gameId, ply, attempt]);

  // Focus the dialog, return focus where it came from, close on Escape
  useEffect(() => {
    returnFocus.current = document.activeElement;
    closeRef.current?.focus();
    return () => { (returnFocus.current as HTMLElement | null)?.focus?.(); };
  }, []);
  // A missed mate or missed win is about the better move, so that line opens first
  const which = picked ?? (data && (data.kind === "missed_mate" || data.kind === "missed_material") ? "best" : "played");
  const line = data ? (which === "played" ? data.played_line : data.best_line) : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if (line && e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); setStep(s => Math.max(0, s - 1)); }
      else if (line && e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); setStep(s => Math.min(line.uci.length, s + 1)); }
    };
    window.addEventListener("keydown", onKey, true);   // capture: Review's own arrow keys stay still
    return () => window.removeEventListener("keydown", onKey, true);
  }, [line, onClose]);

  const q = QUALITY[data?.classification ?? ""] ?? null;
  const boardPx = Math.min(360, (typeof window !== "undefined" ? window.innerWidth : 400) - 64);

  let fen = data?.fen_before ?? "start";
  let arrow: { startSquare: string; endSquare: string; color: string }[] = [];
  let lastSquares: Record<string, CSSProperties> = {};
  if (data && line) {
    fen = fenAfter(data.fen_before, line.uci, step);
    const shown = line.uci[step - 1];
    if (shown) {
      lastSquares = { [shown.slice(0, 2)]: { background: "rgba(214,168,81,0.35)" }, [shown.slice(2, 4)]: { background: "rgba(214,168,81,0.5)" } };
    }
    const next = line.uci[step];
    if (next) arrow = [{ startSquare: next.slice(0, 2), endSquare: next.slice(2, 4), color: "rgba(120, 170, 255, 0.75)" }];
  }
  // Move numbers for the line: it starts at this game's ply
  const linePly = (i: number) => ply + i;

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="explain-title">
        <div className="row between" style={{ alignItems: "flex-start", gap: 12, flexWrap: "nowrap" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="small muted">
              {moveNo(ply)} <b className="mono" style={{ color: q?.color }}>{data?.san ?? ""}{q?.glyph}</b>
              {q && <span style={{ color: q.color, marginLeft: 8 }}>{q.name}</span>}
              {data && !data.yours && <> by your opponent</>}
            </div>
            <h2 id="explain-title" style={{ marginTop: 4 }}>
              {data ? data.headline : error ? "Couldn't explain this move" : "Looking at this move…"}
            </h2>
          </div>
          <button ref={closeRef} className="quiet sm" onClick={onClose} aria-label="Close">Close</button>
        </div>

        {!data && !error && (
          <div className="row" style={{ gap: 10, padding: "24px 0" }}>
            <div className="thinking-spinner" /> <span className="muted">Stockfish is checking the lines…</span>
          </div>
        )}
        {error && (
          <div className="stack sm" style={{ padding: "12px 0" }}>
            <p className="error" role="alert">{error}</p>
            <div><button onClick={() => { setError(null); setAttempt(a => a + 1); }}>Try again</button></div>
          </div>
        )}

        {data && line && (
          // The board column is exactly the board's width, so nothing under it can move the board
          <div className="explain-body" style={{ "--board-col": `${boardPx + 12}px` } as CSSProperties}>
            <div className="stack sm explain-text" style={{ minWidth: 0 }}>
              {data.details.map((d, i) => <p key={i} style={{ color: i === 0 ? "var(--text)" : "var(--text-muted)" }}>{d}</p>)}
              <div className="win-swing">
                <div className="row between small"><span className="muted">{data.yours ? "Your" : "Their"} winning chances</span>
                  <span className="mono">{data.win_before}% → <b style={{ color: q?.color }}>{data.win_after}%</b></span></div>
                <div className="win-track" aria-hidden="true">
                  <div className="win-was" style={{ width: `${data.win_before}%` }} />
                  <div className="win-now" style={{ width: `${data.win_after}%`, background: q?.color ?? "var(--accent)" }} />
                </div>
              </div>
            </div>

            <div className="stack sm explain-board" style={{ alignItems: "center" }}>
              <Segmented
                block
                className="explain-switch"
                label="Which line"
                value={which}
                onChange={v => { setWhich(v); setStep(1); }}
                options={[
                  { value: "played", label: `After ${data.san}` },
                  { value: "best", label: `Better: ${data.best_san}` },
                ]}
              />
              <div className="board-frame">
                <Chessboard options={{
                  position: fen,
                  boardOrientation: orientation,
                  boardStyle: { width: boardPx, height: boardPx, borderRadius: 4 },
                  darkSquareStyle: { backgroundColor: boardTheme.dark },
                  lightSquareStyle: { backgroundColor: boardTheme.light },
                  squareStyles: lastSquares,
                  arrows: arrow,
                  allowDragging: false,
                  allowDrawingArrows: false,
                }} />
              </div>
              <div className="row" style={{ gap: 6, justifyContent: "center" }}>
                <button className="sm" onClick={() => setStep(0)} disabled={step === 0} aria-label="Before the move"><StepIcon dir="first" /></button>
                <button className="sm" onClick={() => setStep(s => s - 1)} disabled={step === 0} aria-label="Previous move"><StepIcon dir="prev" /></button>
                <button className="sm" onClick={() => setStep(s => s + 1)} disabled={step >= line.uci.length} aria-label="Next move"><StepIcon dir="next" /></button>
                <button className="sm" onClick={() => setStep(line.uci.length)} disabled={step >= line.uci.length} aria-label="End of line"><StepIcon dir="last" /></button>
              </div>
              <div className="line-moves" aria-label="The line">
                {line.san.map((s, i) => (
                  <button key={i} className={`line-move mono${step === i + 1 ? " active" : ""}`} onClick={() => setStep(i + 1)}>
                    {(i === 0 || (linePly(i) % 2 === 1)) && <span className="muted">{moveNo(linePly(i))}</span>}{s}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
