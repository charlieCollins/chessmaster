# tests/test_learn_progress.py
import os
os.environ.setdefault("DATABASE_URL", "sqlite://")

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, inspect

from backend.db import init_db
from backend.learn_progress import (START_RATING, REVIEW_DAYS, expected_score, update_rating,
                                    next_review, topic_progress, topic_steps,
                                    PASS_MIN_PUZZLES, PASS_ACCURACY)

T = datetime(2026, 11, 23, 12, 0, tzinfo=timezone.utc)


def test_constants():
    assert START_RATING == 1300.0 and REVIEW_DAYS == (1, 3, 7, 21)


def test_expected_score_equal_ratings_is_half():
    assert expected_score(1300, 1300) == pytest.approx(0.5)
    assert expected_score(1300, 1700) == pytest.approx(1 / 11)


def test_update_uses_k40_then_k20():
    assert update_rating(1300, 1300, True, 0) == pytest.approx(1320)
    assert update_rating(1300, 1300, False, 0) == pytest.approx(1280)
    assert update_rating(1300, 1300, True, 29) == pytest.approx(1320)
    assert update_rating(1300, 1300, True, 30) == pytest.approx(1310)


def test_miss_enters_queue_at_step0():
    assert next_review(None, False, T) == (0, T + timedelta(days=1))


def test_solve_not_in_queue_stays_out():
    assert next_review(None, True, T) is None


def test_steps_advance_then_graduate():
    assert next_review(0, True, T) == (1, T + timedelta(days=3))
    assert next_review(1, True, T) == (2, T + timedelta(days=7))
    assert next_review(2, True, T) == (3, T + timedelta(days=21))
    assert next_review(3, True, T) is None


def test_review_miss_resets():
    assert next_review(2, False, T) == (0, T + timedelta(days=1))


def test_progress_needs_five():
    assert topic_progress([True] * 4) == {"attempts": 4, "solved": 4, "accuracy": None}


def test_progress_last_20():
    p = topic_progress([False] * 5 + [True] * 20)
    assert p == {"attempts": 20, "solved": 20, "accuracy": 1.0}


def test_tables_created():
    eng = create_engine("sqlite://")
    init_db(eng)
    names = set(inspect(eng).get_table_names())
    assert {"learn_attempts", "learn_reviews", "learn_user_state"} <= names


def _puz(attempts, solved):
    return {"attempts": attempts, "solved": solved, "accuracy": solved / attempts if attempts >= 5 else None}


def _steps(studied=False, drills=(0, 0, 0), puzzles=None):
    total, tried, solved = drills
    return topic_steps(studied=studied, drills={"total": total, "tried": tried, "solved": solved},
                       has_puzzles=puzzles is not None, puzzles=_puz(*puzzles) if puzzles else _puz(0, 0))


def test_a_topic_has_a_step_for_each_kind_of_work_it_offers():
    assert [s["key"] for s in _steps()["steps"]] == ["read"]
    assert [s["key"] for s in _steps(drills=(3, 0, 0))["steps"]] == ["read", "find"]
    assert [s["key"] for s in _steps(drills=(3, 0, 0), puzzles=(0, 0))["steps"]] == ["read", "find", "practice"]


def test_status_moves_new_studied_practicing_passed():
    assert _steps(puzzles=(0, 0))["status"] == "new"
    assert _steps(studied=True, puzzles=(0, 0))["status"] == "studied"
    assert _steps(puzzles=(3, 3))["status"] == "practicing"
    assert _steps(studied=True, drills=(2, 1, 1))["status"] == "practicing"


def test_passing_needs_every_step_including_reading():
    assert (PASS_MIN_PUZZLES, PASS_ACCURACY) == (10, 0.7)
    assert _steps(studied=False, puzzles=(10, 7))["status"] == "practicing"    # reading not ticked
    assert _steps(studied=True, puzzles=(10, 7))["status"] == "passed"
    assert _steps(studied=True, drills=(3, 3, 2), puzzles=(10, 7))["status"] == "practicing"
    assert _steps(studied=True, drills=(3, 3, 3), puzzles=(10, 7))["status"] == "passed"
    assert _steps(studied=True)["status"] == "passed"                           # reading-only topic


def test_practice_step_progress_and_what_is_left():
    def practice(*p):
        return next(s for s in _steps(puzzles=p)["steps"] if s["key"] == "practice")
    assert practice(4, 4)["progress"] == pytest.approx(0.4) and not practice(4, 4)["done"]
    assert practice(10, 6)["progress"] == pytest.approx(0.9) and not practice(10, 6)["done"]   # enough, but < 70%
    assert practice(9, 9)["progress"] == pytest.approx(0.9)
    p = practice(10, 7)
    assert p["done"] and p["progress"] == 1 and p["needed"] == 10 and p["accuracy_needed"] == 0.7
    assert (p["attempts"], p["solved"]) == (10, 7)


def test_find_step_counts_solved_positions_and_overall_progress_averages_steps():
    s = _steps(studied=True, drills=(4, 3, 2), puzzles=(5, 5))
    find = next(x for x in s["steps"] if x["key"] == "find")
    assert (find["solved"], find["total"], find["progress"], find["done"]) == (2, 4, 0.5, False)
    assert s["progress"] == pytest.approx((1 + 0.5 + 0.5) / 3)
