# tests/test_learn_content.py
from pathlib import Path

from learn_fixtures import make_tiny_corpus
from backend.learn_content import load_corpus, topic_summaries, topic_detail, find_drill, PIECE_LESSONS

FIG1 = "8/p6p/4k3/8/4K3/8/P5PP/8 w - - 0 1"


def test_summaries_in_spec_order_with_flags(tmp_path):
    c = load_corpus(make_tiny_corpus(tmp_path))
    s = topic_summaries(c)
    assert [t["slug"] for t in s] == ["knights", "forks", "basic-mates"]
    by = {t["slug"]: t for t in s}
    assert by["knights"]["has_drills"] and by["knights"]["has_puzzles"]
    assert not by["forks"]["has_drills"] and by["forks"]["has_puzzles"]
    assert by["basic-mates"]["has_drills"] and not by["basic-mates"]["has_puzzles"]
    assert by["knights"]["group"] == "Pieces" and by["knights"]["summary"] == "Jumpers."


def test_detail_has_sections_and_drills(tmp_path):
    d = topic_detail(load_corpus(make_tiny_corpus(tmp_path)), "knights")
    assert d["ideas"] == ["Rim is dim."] and d["themes"] == ["fork"]
    sec = d["sections"][0]
    assert sec["book_title"] == "Tiny Chess" and sec["section"] == "1" and sec["title"] == "Pawn Endings"
    assert {"kind": "diagram", "fig": "Fig1"} in sec["blocks"]
    drill = d["drills"][0]
    assert drill["ref"] == "tiny:Fig1" and drill["fen"] == FIG1 and drill["topic"] == "knights"
    assert drill["line_uci"] == ["g2g4", "a7a5"] and drill["ask_moves"] == 1
    assert d["diagrams"]["Fig1"]["fen"] == FIG1      # for rendering the Read step


def test_piece_lesson_flag(tmp_path):
    c = load_corpus(make_tiny_corpus(tmp_path))
    assert topic_detail(c, "knights")["piece_lesson"] is True
    assert topic_detail(c, "forks")["piece_lesson"] is False
    assert "knights" in PIECE_LESSONS


def test_unknown_topic_is_none(tmp_path):
    assert topic_detail(load_corpus(make_tiny_corpus(tmp_path)), "nope") is None


def test_find_drill_by_ref(tmp_path):
    c = load_corpus(make_tiny_corpus(tmp_path))
    assert find_drill(c, "tiny:Fig1")["line_san"] == ["g4", "a5"]
    assert find_drill(c, "tiny:Fig99") is None


def test_real_corpus_loads():
    c = load_corpus(Path(__file__).resolve().parent.parent / "corpus")
    assert len(topic_summaries(c)) == 23
    assert topic_detail(c, "knights")["drills"]


# ── Leaving part of a section out of a topic (topics.toml `skip`) ──────────────

import pytest

from corpus_tools.topics import trim_section

BLOCKS = [
    {"kind": "para", "text": "Intro about two knights."},
    {"kind": "diagram", "fig": "Fig32"},
    {"kind": "para", "text": "**Example 29.**—Two knights."},
    {"kind": "diagram", "fig": "Fig33"},
    {"kind": "para", "text": "**Example 30.**—Bishop and pawn."},
    {"kind": "diagram", "fig": "Fig34"},
]


def test_trim_replaces_the_passage_with_a_pointer():
    skip = {"book": "b:14", "until": "**Example 30.**", "note": "Two knights and a pawn.", "see": "knights"}
    blocks, figs = trim_section(BLOCKS, skip)
    assert figs == ["Fig32", "Fig33"]
    assert blocks[0] == {"kind": "see", "text": "Two knights and a pawn.", "topic": "knights"}
    assert blocks[1:] == BLOCKS[4:]


def test_trim_from_marker_to_the_end_without_a_pointer_topic():
    blocks, figs = trim_section(BLOCKS, {"book": "b:14", "from": "**Example 30.**", "note": "Left out."})
    assert figs == ["Fig34"]
    assert blocks == BLOCKS[:4] + [{"kind": "see", "text": "Left out.", "topic": None}]


def test_trim_fails_loudly_when_a_marker_is_missing():
    # A corpus rebuild that changes the text must not silently skip the wrong passage
    with pytest.raises(ValueError, match="Example 99"):
        trim_section(BLOCKS, {"book": "b:14", "until": "**Example 99.**", "note": "x"})


def _real():
    return load_corpus(Path(__file__).resolve().parent.parent / "corpus")


def test_bishops_leaves_out_the_two_knights_opening():
    c = _real()
    d = topic_detail(c, "bishops")
    sec = next(s for s in d["sections"] if s["section"] == "14")
    figs = [b["fig"] for b in sec["blocks"] if b["kind"] == "diagram"]
    assert "Fig32" not in figs and "Fig33" not in figs and "Fig34" in figs
    assert sec["blocks"][0]["kind"] == "see"
    assert sec["blocks"][0]["topic"] == "knights" and sec["blocks"][0]["topic_title"] == "Knights"
    assert sec["blocks"][1]["text"].startswith("**Example 30.**")
    refs = [x["ref"] for x in d["drills"]]
    assert "capablanca-chess-fundamentals:Fig33" not in refs
    assert "Fig32" not in d["diagrams"] and "Fig33" not in d["diagrams"]


def test_knights_keeps_the_two_knights_opening():
    refs = [x["ref"] for x in topic_detail(_real(), "knights")["drills"]]
    assert "capablanca-chess-fundamentals:Fig33" in refs


def test_every_pointer_names_a_topic_that_covers_what_was_left_out():
    c = _real()
    for t in c.topics:
        for sk in t.get("skip", []):
            if not sk.get("see"):
                continue
            book, num = sk["book"].split(":")
            sec = next(s for s in c.books[book]["sections"] if s["section"] == num)
            _, left_out = trim_section(sec["blocks"], sk)
            shown = {b["fig"] for s in topic_detail(c, sk["see"])["sections"] for b in s["blocks"] if b["kind"] == "diagram"}
            assert set(left_out) <= shown, (t["slug"], sk["see"], left_out)


def test_trim_marker_can_be_a_diagram():
    blocks, figs = trim_section(BLOCKS, {"book": "b:14", "from": "Fig33", "until": "**Example 30.**", "note": "x"})
    assert figs == ["Fig33"] and blocks[:3] == BLOCKS[:3] and blocks[3]["kind"] == "see"


def test_piece_topics_only_drill_positions_with_that_piece():
    import chess
    c = _real()
    for slug, pt in (("bishops", chess.BISHOP), ("knights", chess.KNIGHT)):
        for x in topic_detail(c, slug)["drills"]:
            b = chess.Board(x["fen"])
            assert b.pieces(pt, chess.WHITE) | b.pieces(pt, chess.BLACK), (slug, x["fig"])


def test_bishops_and_knights_share_no_find_the_move_position():
    c = _real()
    refs = lambda s: {x["ref"] for x in topic_detail(c, s)["drills"]}
    assert not refs("bishops") & refs("knights")
