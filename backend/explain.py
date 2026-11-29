# backend/explain.py
"""Why a flagged move was bad, in plain words.

Stockfish gives two lines: what follows the move that was played, and what follows its own best
move. A few fixed rules read them, first match wins:
  1. the move allows a forced mate       ("g4 allows mate in 1.")
  2. the best move was a forced mate     ("Qxf7# was mate in 1.")
  3. the move loses material             ("Qg4 loses a queen.")
  4. the best move would win material    ("Bxg4 would have won a queen.")
  5. otherwise it's positional           ("Nc3 was stronger." + no material changes hands)
The winning-chances numbers come from the stored analysis, so they agree with the move's label.
"""
from collections import Counter
from dataclasses import dataclass
from typing import Callable

import chess
import chess.engine

from .engine import MATE_CP, ChessEngine, _white_cp
from .game_utils import win_percent

EXPLAIN_VERSION = 2      # bump to recompute cached explanations after changing the rules
EXPLAIN_TIME = 0.5       # seconds of Stockfish per line (two lines per explanation)
SHOWN_PLIES = 8          # moves of each line sent to the board

VALUES = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
NAMES = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook", chess.QUEEN: "queen"}
COUNT_WORDS = {1: "a", 2: "two", 3: "three", 4: "four"}


@dataclass
class Line:
    moves: list[chess.Move]          # starts with the candidate move (played or best)
    cp: float                        # White-POV eval after the candidate move
    mover_mates_in: int | None       # the side to move forces mate in N, counting the candidate move
    opponent_mates_in: int | None    # after the candidate move, the opponent forces mate in N


# ── Material ────────────────────────────────────────────────────────────────

def _counts(board: chess.Board, color: chess.Color) -> Counter:
    return Counter({pt: len(board.pieces(pt, color)) for pt in VALUES})


def material_swing(board: chess.Board, moves: list[chess.Move], min_plies: int = 4, max_plies: int = 10
                   ) -> tuple[dict[int, int], dict[int, int]]:
    """(lost, won) piece counts for the side to move along `moves`, counted at the first quiet
    position after `min_plies` (no check, next move not a capture) so trades are counted whole.
    Same-type trades cancel (a pawn for a pawn is nothing); a promotion counts as a won piece."""
    mover = board.turn
    b = board.copy(stack=False)
    start_me, start_them = _counts(b, mover), _counts(b, not mover)
    line = moves[:max_plies]
    for i, mv in enumerate(line):
        b.push(mv)
        nxt = line[i + 1] if i + 1 < len(line) else None
        if i + 1 >= min_plies and not b.is_check() and (nxt is None or not b.is_capture(nxt)):
            break
    end_me, end_them = _counts(b, mover), _counts(b, not mover)
    lost, won = {}, {}
    for pt in VALUES:
        net = (start_them[pt] - end_them[pt]) - (start_me[pt] - end_me[pt])   # + = gained this type
        if net > 0:
            won[pt] = net
        elif net < 0:
            lost[pt] = -net
    return lost, won


def _value(pieces: dict[int, int]) -> int:
    return sum(VALUES[pt] * n for pt, n in pieces.items())


def _pieces_text(pieces: dict[int, int]) -> str:
    parts = []
    for pt in sorted(pieces, key=lambda p: -VALUES[p]):
        n = pieces[pt]
        parts.append(f"{COUNT_WORDS.get(n, str(n))} {NAMES[pt]}{'s' if n > 1 else ''}")
    return " and ".join(parts)


def _trade_text(give: dict[int, int], get: dict[int, int]) -> str:
    """'a knight', 'a knight for a pawn', 'the exchange' (rook for bishop or knight)."""
    # Name the pieces that matter: a pawn picked up later in the line is noise next to a knight
    def main(p: dict[int, int]) -> dict[int, int]:
        pieces = {pt: n for pt, n in p.items() if pt != chess.PAWN}
        return pieces or p
    give, get = main(give), main(get)
    minors = ({chess.KNIGHT: 1}, {chess.BISHOP: 1})
    if give == {chess.ROOK: 1} and get in minors:
        return "the exchange"
    return _pieces_text(give) + (f" for {_pieces_text(get)}" if get else "")


# ── Building the explanation ────────────────────────────────────────────────

def _sans(board: chess.Board, moves: list[chess.Move]) -> list[str]:
    b, out = board.copy(), []
    for mv in moves:
        out.append(b.san(mv))
        b.push(mv)
    return out


def build_explanation(board: chess.Board, played: Line, best: Line,
                      eval_before: float | None, eval_after: float | None, yours: bool) -> dict:
    """Plain-words explanation of `played` (vs `best`) from the position `board` (before the move)."""
    mover = board.turn
    def win(cp: float) -> float:
        w = win_percent(cp)
        return w if mover == chess.WHITE else 100 - w

    san, best_san = board.san(played.moves[0]), board.san(best.moves[0])
    played_sans = _sans(board, played.moves[:SHOWN_PLIES])
    reply = played_sans[1] if len(played_sans) > 1 else None
    p_lost, p_won = material_swing(board, played.moves)
    b_lost, b_won = material_swing(board, best.moves)
    p_net, b_net = _value(p_won) - _value(p_lost), _value(b_won) - _value(b_lost)

    if played.opponent_mates_in:
        kind = "allows_mate"
        headline = f"{san} allows mate in {played.opponent_mates_in}."
        line = ("Your opponent can force checkmate from here." if yours
                else "You could force checkmate from here.") + " Step through it on the board."
    elif best.mover_mates_in and not (played.mover_mates_in and played.mover_mates_in <= best.mover_mates_in):
        kind = "missed_mate"
        headline = f"{best_san} was mate in {best.mover_mates_in}."
        line = f"Step through the mate on the board."
    elif p_net <= -1 and p_net < b_net:
        kind = "loses_material"
        headline = f"{san} loses {_trade_text(p_lost, p_won)}."
        line = (f"Stockfish's reply is {reply}. " if reply else "") + "Step through the line on the board to see how."
    elif b_net >= 1 and b_net > p_net:
        kind = "missed_material"
        headline = f"{best_san} would have won {_trade_text(b_won, b_lost)}."
        line = "Step through the line on the board to see how."
    else:
        kind = "positional"
        headline = f"{best_san} was stronger."
        line = (f"No material changes hands. Stockfish just rates the position after {best_san} higher. "
                f"Compare the two lines on the board.")

    before = win(eval_before if eval_before is not None else best.cp)
    after = win(eval_after if eval_after is not None else played.cp)
    details = [line]   # the winning-chances change is shown as a bar from win_before/win_after
    close = kind == "positional" and win(best.cp) - win(played.cp) < 5
    if close:
        details.append(f"On a longer look Stockfish rates {san} nearly as good as {best_san}, so this one was close.")

    return {
        "v": EXPLAIN_VERSION,
        "kind": kind, "headline": headline, "details": details,
        "san": san, "best_san": best_san, "yours": yours,
        "mover": "white" if mover == chess.WHITE else "black",
        "win_before": round(before), "win_after": round(after), "close_call": close,
        "fen_before": board.fen(),
        "played_line": {"uci": [m.uci() for m in played.moves[:SHOWN_PLIES]], "san": played_sans},
        "best_line": {"uci": [m.uci() for m in best.moves[:SHOWN_PLIES]], "san": _sans(board, best.moves[:SHOWN_PLIES])},
    }


def _line(eng: ChessEngine, board: chess.Board, move: chess.Move) -> Line:
    mover = board.turn
    after = board.copy()
    after.push(move)
    if after.is_checkmate():
        return Line([move], MATE_CP if mover == chess.WHITE else -MATE_CP, 1, None)
    score, pv = eng.principal_variation(after, time_limit=EXPLAIN_TIME)
    if score is None:   # stalemate or another draw
        return Line([move], 0.0, None, None)
    mate = score.pov(mover).mate()
    return Line([move] + pv, _white_cp(score),
                mate + 1 if mate is not None and mate > 0 else None,
                -mate if mate is not None and mate < 0 else None)


def explain_move(board: chess.Board, played: chess.Move, best: chess.Move,
                 eval_before: float | None, eval_after: float | None, yours: bool,
                 run_engine: Callable) -> dict:
    """Explain `played` from `board` (the position before it), using `run_engine(fn)` for Stockfish."""
    played_line, best_line = run_engine(lambda eng: (_line(eng, board, played), _line(eng, board, best)))
    return build_explanation(board, played_line, best_line, eval_before, eval_after, yours)
