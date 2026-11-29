# tests/test_explain.py
"""Mistake explainer: why a flagged move was bad, from Stockfish lines + fixed rules."""
import os
os.environ["DATABASE_URL"] = "sqlite://"

import chess
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from backend.db import Base, Game, Move
from backend.engine import ChessEngine
from backend.explain import Line, build_explanation, explain_move, material_swing
from backend.main import app, get_db


def board_after(*sans: str) -> chess.Board:
    b = chess.Board()
    for s in sans:
        b.push_san(s)
    return b


@pytest.fixture(scope="module")
def run_engine():
    eng = ChessEngine(full_strength=True)
    yield lambda fn: fn(eng)
    eng.close()


# ── Material along a line ───────────────────────────────────────────────────

def test_material_swing_counts_a_hung_queen():
    b = board_after("e4", "d5")
    lost, won = material_swing(b, [chess.Move.from_uci(u) for u in ["d1g4", "c8g4", "g1f3", "g8f6"]])
    assert lost == {chess.QUEEN: 1}
    assert won == {}


def test_material_swing_waits_for_the_exchange_to_finish():
    # 1.e4 e5 2.Nf3 Nc6 3.Nxe5? Nxe5: White gets a pawn, loses a knight
    b = board_after("e4", "e5", "Nf3", "Nc6")
    lost, won = material_swing(b, [chess.Move.from_uci(u) for u in ["f3e5", "c6e5", "d2d4", "e5g6"]])
    assert lost == {chess.KNIGHT: 1}
    assert won == {chess.PAWN: 1}


# ── Rules, with real Stockfish lines ────────────────────────────────────────

def test_hanging_the_queen_is_explained_as_losing_it(run_engine):
    b = board_after("e4", "d5")
    ex = explain_move(b, chess.Move.from_uci("d1g4"), chess.Move.from_uci("e4d5"),
                      eval_before=30, eval_after=-900, yours=True, run_engine=run_engine)
    assert ex["kind"] == "loses_material"
    assert "queen" in ex["headline"]
    assert ex["played_line"]["san"][:2] == ["Qg4", "Bxg4"]
    assert ex["best_line"]["san"][0] == "exd5"


def test_missing_mate_in_one(run_engine):
    b = board_after("e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6")
    ex = explain_move(b, chess.Move.from_uci("d2d3"), chess.Move.from_uci("h5f7"),
                      eval_before=10000, eval_after=-200, yours=True, run_engine=run_engine)
    assert ex["kind"] == "missed_mate"
    assert ex["headline"] == "Qxf7# was mate in 1."


def test_allowing_mate(run_engine):
    b = board_after("f3", "e5")
    ex = explain_move(b, chess.Move.from_uci("g2g4"), chess.Move.from_uci("e2e4"),
                      eval_before=-100, eval_after=-10000, yours=True, run_engine=run_engine)
    assert ex["kind"] == "allows_mate"
    assert ex["headline"] == "g4 allows mate in 1."
    assert ex["played_line"]["san"] == ["g4", "Qh4#"]


def test_not_taking_a_free_queen(run_engine):
    b = board_after("e4", "d5", "Qg4")
    ex = explain_move(b, chess.Move.from_uci("a7a6"), chess.Move.from_uci("c8g4"),
                      eval_before=-900, eval_after=0, yours=False, run_engine=run_engine)
    assert ex["kind"] == "missed_material"
    assert ex["headline"] == "Bxg4 would have won a queen."
    assert ex["yours"] is False


# ── Rules, with hand-made lines (no engine) ─────────────────────────────────

def test_quiet_mistake_says_no_material_changes_hands():
    b = board_after("e4", "e5", "Nf3")
    played = Line([chess.Move.from_uci("a7a6")], cp=80, mover_mates_in=None, opponent_mates_in=None)
    best = Line([chess.Move.from_uci("b8c6")], cp=20, mover_mates_in=None, opponent_mates_in=None)
    ex = build_explanation(b, played, best, eval_before=20, eval_after=110, yours=True)
    assert ex["kind"] == "positional"
    assert ex["win_before"] > ex["win_after"]
    assert any("No material" in d for d in ex["details"])


def test_a_deeper_look_can_call_it_close():
    b = board_after("e4", "e5", "Nf3")
    played = Line([chess.Move.from_uci("a7a6")], cp=25, mover_mates_in=None, opponent_mates_in=None)
    best = Line([chess.Move.from_uci("b8c6")], cp=20, mover_mates_in=None, opponent_mates_in=None)
    ex = build_explanation(b, played, best, eval_before=20, eval_after=110, yours=True)
    assert ex["close_call"] is True


# ── API ─────────────────────────────────────────────────────────────────────

test_db = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Base.metadata.create_all(test_db)
client = TestClient(app, raise_server_exceptions=False)


@pytest.fixture(autouse=True)
def db_override():
    def override():
        with Session(test_db) as s:
            yield s
    prev = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    yield
    if prev is None:
        app.dependency_overrides.pop(get_db, None)
    else:
        app.dependency_overrides[get_db] = prev


def _analysed_game(ucis: list[str], flags: dict[int, tuple[str, str, float]]) -> int:
    """A finished, analysed game; flags[ply] = (classification, best_uci, eval_cp after)."""
    with Session(test_db) as db:
        g = Game(player_color="white", engine_elo=1300, result="0-1", analyzed=1)
        db.add(g)
        db.commit()
        b = chess.Board()
        for ply, u in enumerate(ucis, start=1):
            mv = chess.Move.from_uci(u)
            cls, best, ev = flags.get(ply, ("good", u, 0.0))
            db.add(Move(game_id=g.id, ply=ply, uci=u, san=b.san(mv), classification=cls, best_uci=best, eval_cp=ev))
            b.push(mv)
        db.commit()
        return g.id


def test_explain_endpoint_explains_and_caches(monkeypatch):
    import backend.main as main
    gid = _analysed_game(["e2e4", "d7d5", "d1g4", "c8g4"],
                         {2: ("good", "d7d5", 40.0), 3: ("blunder", "e4d5", -900.0)})
    res = client.get(f"/api/game/{gid}/explain/3")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["kind"] == "loses_material" and body["san"] == "Qg4" and body["best_san"] == "exd5"
    assert body["fen_before"] == board_after("e4", "d5").fen()

    # Second time comes from the database: no engine needed
    monkeypatch.setattr(main, "run_hint_engine", lambda fn: (_ for _ in ()).throw(AssertionError("engine used")))
    again = client.get(f"/api/game/{gid}/explain/3")
    assert again.status_code == 200 and again.json() == body


def test_explain_endpoint_rejects_unknown_ply_and_unanalysed_games():
    gid = _analysed_game(["e2e4"], {})
    assert client.get(f"/api/game/{gid}/explain/9").status_code == 404
    with Session(test_db) as db:
        db.get(Game, gid).analyzed = 0
        db.commit()
    assert client.get(f"/api/game/{gid}/explain/1").status_code == 400
