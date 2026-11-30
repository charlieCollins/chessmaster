# Chess Trainer

Self-hosted chess trainer web app. FastAPI backend + React (Vite TS) frontend.
Single user, no app-level auth. Live at https://chess.azimondia.com behind Cloudflare Access (see Hosting); also runs locally.

## Quick Start

### One command (recommended)
```bash
./chess.sh             # start backend + frontend
./chess.sh stop        # stop both
./chess.sh restart     # stop then start
```

- Backend:  http://localhost:8000
- Frontend: http://localhost:5174

### Manual
```bash
# Terminal 1 — backend
source .venv/bin/activate
pip install -r requirements-dev.txt   # first time only (runtime deps: requirements.txt)
uvicorn backend.main:app --reload

# Terminal 2 — frontend
cd frontend && npm install && npm run dev
```

The Vite dev server proxies `/api` to `localhost:8000`, so the frontend always calls same-origin `/api/...`.

### Tests
```bash
source .venv/bin/activate
pytest -v
```

## Game IDs & game files (read this when the user mentions a game)

Every game has a short public ID like `k7m2qx` (shown in Play, Review and Home, click to copy).
The full game is kept in **`games/<id>.pgn`** (git-ignored; `GAMES_DIR` env overrides), rewritten on
start, every move, takeback, resign and analysis — so it's current even mid-game.

**When the user says "game k7m2qx …" / "teach me from k7m2qx", read `games/k7m2qx.pgn` first.**
It's standard PGN: headers include `GameId`, `White`/`Black` (`Player` vs e.g. `Maia 1300`),
`Result`, `Termination`, and after analysis `WhiteAccuracy`/`BlackAccuracy`. After analysis each move
has `{ [%eval 0.35] }` (White POV, pawns; `#N` = mate), and flagged moves carry NAGs
`$6`=?! inaccuracy, `$2`=? mistake, `$4`=?? blunder plus a comment like `Mistake. Best was Nf3.`
Use python-chess (`chess.pgn.read_game`) to replay positions when explaining.

## Chess corpus (read this when teaching a topic)

`corpus/` holds public-domain / CC0 study material — see `corpus/README.md`.
- **Teaching a topic** ("teach me knights", "pins", "rook endings"): start at `corpus/topics/<topic>.md`
  (index: `corpus/topics/README.md`). It links the relevant book sections and lists puzzle themes.
- **Books:** `corpus/books/capablanca-chess-fundamentals/` — chapters as markdown, every diagram a verified
  ```` ```fen ```` block with the book's main line in SAN; `games.pgn` = his 14 annotated games.
- **Puzzles:** `corpus/puzzles/puzzles.sqlite` (6.2M Lichess puzzles, git-ignored) —
  `corpus_tools.puzzles.puzzles_for_theme(db, theme, lo, hi, min_plays=1000, min_popularity=80)`.
  Puzzle `fen` is *before* the opponent's move; `moves[0]` is that move, the solution is `moves[1:]`.
- **Rebuild:** `scripts/fetch_corpus.sh` then `.venv/bin/python scripts/build_corpus.py [puzzles]`.
  Never hand-edit generated files; edit `books/*/diagrams.tsv` or `topics/topics.toml`.
  A topic takes whole book sections; `skip = [{book, from?, until?, note, see?}]` in topics.toml leaves a passage out
  (markers = paragraph start text or a diagram like `Fig35`) and shows `note` with a link to the `see` topic. Tests check every
  Bishops/Knights drill has that piece on the board and the two share none.
- Tools: `corpus_tools/descriptive.py` (old "P - K 4" notation → moves), `gutenberg_html.py`, `mainline.py`, `book.py`, `puzzles.py`, `topics.py`.

## Users and links

Every game and all Learn progress belong to a user. `backend/identity.py` (`current_user` dependency): behind
Cloudflare Access it verifies the signed `Cf-Access-Jwt-Assertion` token (team domain + app audience from
`/etc/chess/chess.env` on the server) and uses its email; never trusts a plain email header. Locally (no CF config)
everyone is `CHESS_LOCAL_USER` (default `local`). Another user's game returns 404. `init_db()` gives pre-sign-in rows
to `CHESS_OWNER`. Links: `/?id=<public_id>` opens that game's Review (`frontend/src/links.ts`); the ID badge copies it.

## Architecture

- `backend/main.py` — FastAPI app, routes, lifespan (engine init/shutdown)
- `backend/engine.py` — Stockfish wrapper (`get_best_move`, `evaluate`, `full_strength` param) + `EngineSlot` (lock + auto-restart after a Stockfish crash)
- `backend/db.py` — SQLAlchemy models: Game, Move. SQLite at `chess.db` (env: `DATABASE_URL`)
- `backend/game_utils.py` — `reconstruct_board`, `generate_pgn`, win%-based `classify_move`, shared `accuracy_summary`
- `backend/game_files.py` — `games/<public_id>.pgn` per game: `annotated_pgn`, `write_game_file`, `write_missing_game_files` (run at startup)
- `backend/analysis.py` — Post-game analysis: iterates all moves, classifies each with full-strength Stockfish
- `backend/config.py` — App configuration: timing constants (ENGINE_MOVE_TIME, HINT_TIME, ANALYSIS_TIME, LIVE_EVAL_TIME), DEFAULT_ENGINE_ELO, CORS_ORIGINS
- `frontend/src/App.tsx` — Routing shell (Home / Play / Learn / Review pages)
- `frontend/src/index.css` — the design system: tokens (felt green / ivory / brass; IBM Plex Sans, Sans Condensed, Serif for book text, Mono for notation) and the shared classes (`button` + `.primary/.quiet/.danger`, `.sm/.lg`, `.seg`, `.panel`, `.page-head`, `.section-head`, `.stat`, `.tag`, `.data-table`, `.move-table`, `.board-frame`, `.topic-card`, `.tabs`). Sentence case everywhere, no all-caps labels.
- `frontend/src/ui.tsx` — shared components every page uses: `PageHead`, `SectionHead`, `Panel`, `Segmented` (radio-group choice), `Field`, `Stat`, `QualityDot`/`QualityLegend`, `Meter`, `StepIcon`
- `frontend/src/themes.ts` — board colour themes (Walnut, Tournament, Slate, Mahogany, Night, Stone); they recolour only the board squares
- `frontend/src/config.ts` — Frontend config: `API` base (default `""` = same origin; override via `VITE_API_BASE`) and UI timing constants
- `frontend/src/opponents.ts` — `opponentLabel` ("Maia 1300" / "Stockfish ~1000"), picker value encoding
- `frontend/src/boardTap.ts` — tap-to-move rules (`tapAction`: select / switch piece / move / deselect) and selection highlights (gold ring + dots on legal targets) shared by Play and SolveBoard; `viewport.ts` has `useNarrow` (≤768px phone layout) and `DRAG_ACTIVATION_PX` (12px on touch so taps aren't lost as tiny drags)
- `frontend/src/classify.ts` — Win%-based move classification for live Play highlights (mirrors `game_utils.py`)
- `frontend/src/pages/Home.tsx` — Dashboard: win/loss stats + completed game history table
- `frontend/src/pages/Play.tsx` — Interactive board, play vs engine, color/ELO selection, eval bar, hint, best-reply; when the computer moves first, the starting position shows for 1s before its move (FIRST_MOVE_DELAY_MS); the result card appears 1.2s after the final move (RESULT_REVEAL_MS), under the board
- `frontend/src/pages/Review.tsx` — Annotated game replay with nav controls, run-analysis button, accuracy score; clicking a flagged move (or Why?) opens `components/MoveExplainer.tsx`
- `backend/explain.py` — "Why was this a mistake?": Stockfish's line after the move played and after the best move, read by fixed rules (allows mate › missed mate › loses material › missed material › positional); material is counted at the first quiet position after 4 plies
- `frontend/src/pages/Learn.tsx` — Learn hub: Topics (cards by group with state + accuracy) / My progress (`learn/Progress.tsx`: rating chart, every topic's state: not started → read → practicing → passed), review button, Openings card
- `frontend/src/pages/learn/` — `TopicLesson` (Read → Find the move → Practice; the step tabs are the topic's checklist, `steps.tsx` has their wording), `SolveBoard` (solve a line on the board: first try counts, retry, show solution, promotion), `solveLine.ts` (pure solving rules, vitest), `BookText`, `ReviewSession`, `api.ts` (typed `/api/learn` client), `PieceLessons.tsx` + `Openings.tsx` (the original hand-written lessons), `shared.tsx`/`boardUtils.ts`
- `backend/learn_api.py` — `/api/learn` router; `learn_content.py` (topics + book.json → lessons/drills); `learn_progress.py` (Elo puzzle rating, 1/3/7/21-day review schedule, topic progress, `topic_steps` = the pass rule)
- `frontend/src/data/openings.ts` — Opening data: 18 openings (58 lines) with SAN move sequences

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/engines` | Opponent families available: `{maia: {available, levels}}` (no sign-in needed) |
| GET | `/api/me` | The signed-in user: `{user}` (email behind Cloudflare Access; `local` in development) |
| GET | `/api/games/lookup?id=` | Resolve a shareable link (`?id=k7m2qx` or `?id=123`) to `{game_id, public_id}` — own games only |
| POST | `/api/game` | Start new game (`player_color`, `engine` = `stockfish`\|`maia`, `engine_elo`; Maia levels 1100–1900, 400 if Maia not installed) |
| GET | `/api/game/{id}` | Get game state + moves (+ per-side `accuracy` once analyzed) |
| POST | `/api/game/{id}/move` | Make a move. Returns engine reply, `eval_cp` (after your move), `engine_eval_cp` (after the reply), `termination`. Nothing is saved if the engine fails. |
| POST | `/api/game/{id}/takeback` | Undo last two plies (marks game `assisted=1`) |
| POST | `/api/game/{id}/resign` | Resign the game |
| DELETE | `/api/game/{id}` | Delete a game and its moves |
| POST | `/api/game/{id}/analyze` | Run post-game Stockfish analysis (~4–30s). Idempotent: returns `already_analyzed` if done (Play auto-analyzes at game end) |
| GET | `/api/game/{id}/explain/{ply}` | Why move `ply` was good/bad: `headline`, `details`, `kind`, win% before/after, `played_line` + `best_line` (uci/san). ~1s on the hint engine, then cached in `moves.explanation` (`EXPLAIN_VERSION` bump recomputes). 400 if not analyzed |
| GET | `/api/game/{id}/hint` | Best move for current position (marks game `assisted=1`) |
| POST | `/api/engine/best` | Best move for any FEN (`{fen}`) — NOT tracked as assisted; rejects impossible positions (they crash Stockfish) |
| GET | `/api/games` | List completed games (with player `accuracy`) |
| GET | `/api/stats` | Aggregate win/loss/accuracy stats |
| GET | `/api/learn/topics` | Topics by group with progress, `rating` (puzzle rating, starts 1300), `reviews_due` |
| GET | `/api/learn/topics/{slug}` | Ideas, Capablanca sections (blocks), drills (diagram FEN + main line), `puzzles_available` |
| GET | `/api/learn/topics/{slug}/puzzles?n=10` | Unseen quality Lichess puzzles near your rating (±150, widened to ±300); 503 if the puzzle DB isn't built |
| POST | `/api/learn/attempts` | Record a try (`kind` puzzle/book, `context` lesson/review, `solved` first try, `revealed`). Only a first lesson attempt at a puzzle is rated; misses enter the review queue |
| GET | `/api/learn/reviews` | Positions due for review, oldest first |
| GET | `/api/learn/status` | Per-topic state (`new`/`studied`/`practicing`/`passed`), `progress` 0–1, `steps`, puzzle + drill counts, reviews queued, last activity; `rating_history`, `counts` |
| POST / DELETE | `/api/learn/topics/{slug}/studied` | Tick / untick "I've read this" (the Read step) |

**Passing a topic** (`topic_steps`): every step the topic has must be done — Read (ticked), Find the move (every Capablanca position's latest try solved), Practice (≥70% of the last 10–20 rated puzzles, at least 10). `/api/learn/topics` carries each topic's `status`, `progress`, `steps` plus course `passed`/`total`. UI copy is US English (practice, analyze, color).
| POST | `/api/learn/judge` | `{fen, move, expected}` → is a different move in a book drill also good (win% loss < 5) or mate? |

**Note on `GET /api/game/{id}` moves:** Per-move `eval_cp` and `eval_loss_cp` are stored in the DB during analysis but NOT returned in the response. Only `classification` and `best_uci` are returned. Live evals are returned during gameplay via `POST /api/game/{id}/move`; both come from the full-strength engine.

## Engine Strength Modes

Opponent = `games.engine` + `games.engine_elo`.

| Engine / range | Mode | Notes |
|-------|------|-------|
| Maia 1100–1900 | lc0 + Maia net, 1 node | Human-trained (Lichess ratings). Samples among moves Maia gives ≥5% probability. Default in UI. |
| Stockfish <1320 | `Skill Level` 0–20 | Move randomization; approximate ELOs only |
| Stockfish 1320–3190 | `UCI_Elo` | Stockfish-calibrated at longer time controls; plays somewhat weaker at our 0.1s/move |

Skill Level mapping (`_SKILL_BY_ELO` in `engine.py`):
- ≤1000 → Skill 0, ≤1100 → Skill 3, ≤1200 → Skill 6, ≤1300 → Skill 9 (UI options: 1000/1100/1200/1300)

**Important**: Stockfish's Elo scale isn't human ratings: measured 2026-11-22, Skill 0 ≈ 1030 on Stockfish's scale, yet it almost never hangs material, so it plays far above a human 1000. That's why Maia exists.

Three `EngineSlot`s in `main.py` (each lock-guarded, lazily started, restarted once on crash):
- `_game_engine` / `_maia_engine` (via `run_game_engine(engine, elo, fn)`) — opponent, ONLY chooses the opponent's moves
- `_hint_engine` (via `run_hint_engine(fn)`) — full strength; every eval/best move shown to the player

## Key Dependencies

- `chess` (python-chess) — board logic, FEN/PGN, move validation, UCI engine protocol
- Stockfish binary — `STOCKFISH_PATH` env var if set, else `shutil.which("stockfish")`, else bare `"stockfish"` (fails clearly if not installed)
- lc0 + Maia weights (optional) — `LC0_PATH` env or `lc0` on PATH (locally `~/.local/bin/lc0` → `~/.local/src/lc0/build/release/lc0`); weights `maia-{1100..1900}.pb.gz` in `MAIA_WEIGHTS_DIR` (default `~/.local/share/maia`). Without them Maia is hidden.
- `react-chessboard` v5 — interactive board component (uses `options={{...}}` prop, not flat props)
- `chess.js` — client-side FEN reconstruction for move replay in Review and Learn pages

## Eval Convention

Centipawns from White's perspective (positive = good for White). Mate = ±10000 (minus distance to mate).
Play page converts to player's POV for display. The Play eval panel shows the eval of the position on the
board (`engine_eval_cp`); the "Last move" delta compares evals immediately before/after *your* move only.

## Move Classification Thresholds

Classification uses **win-percentage points lost** (Lichess model:
`win% = 50 + 50·(2/(1+e^(−0.00368208·cp)) − 1)`), so the same cp swing matters less in decided positions.
Playing the engine's own top move is always `best`. Same thresholds live in `game_utils.py` and `frontend/src/classify.ts`.

| Classification | Win% lost |
|----------------|-----------|
| Best | engine's top move, or <= 0 |
| Good | < 5 |
| Inaccuracy | 5–10 |
| Mistake | 10–15 |
| Blunder | >= 15 |

**Accuracy** (Home stats, games list, Review) = mean per-move score: best 100, good 85, inaccuracy 60, mistake 30, blunder 0 (`ACCURACY_WEIGHTS` in `game_utils.py`).

## Assisted Tracking

Games record `assisted = 1` when the player uses the **Hint: best move** button or **Take back** while the game is active (not after game over). The after-the-fact buttons (**Best instead of mine**, **Rate my last move**, **Their best reply**, the **Rate every move** highlights) do NOT count as assisted.

## DB Schema

```
games
  id            INTEGER PK
  pgn           TEXT
  result        TEXT        -- "1-0", "0-1", "1/2-1/2", "*"
  player_color  TEXT        -- "white" | "black"
  engine_elo    INTEGER
  engine        TEXT        -- "stockfish" (default) | "maia"
  public_id     TEXT UNIQUE -- short ID (e.g. "k7m2qx"); names games/<id>.pgn; backfilled by init_db()
  played_at     DATETIME
  source        TEXT        -- game source; default "local" (reserved for future PGN import)
  analyzed      INTEGER     -- 0 | 1
  assisted      INTEGER     -- 0 | 1 (hint used during active play)
  user          TEXT        -- owner (email); indexed. learn_attempts / learn_reviews have it too

moves
  id            INTEGER PK
  game_id       INTEGER FK → games.id
  ply           INTEGER     -- 1-indexed
  uci           TEXT        -- e.g. "e2e4"
  san           TEXT        -- e.g. "e4"
  classification TEXT       -- best | good | inaccuracy | mistake | blunder
  eval_cp       FLOAT       -- centipawn evaluation after this move (white's POV, nullable)
  eval_loss_cp  FLOAT       -- raw centipawns lost vs the best move, 0–2000 (nullable, populated during analysis;
                            -- added to old DBs by init_db() migration). Classification uses win%, not this.
  best_uci       TEXT       -- Stockfish's best move UCI string at that position (populated during analysis, nullable)
  explanation    TEXT       -- cached JSON from explain.py (first "why?" click; nullable)
  UNIQUE INDEX ux_moves_game_ply (game_id, ply)

learn_attempts   -- every try at a Learn position (the daily trainer's input)
  kind ("puzzle"|"book"), ref (Lichess id | "<book>:<Fig>"), topic, context ("lesson"|"review"),
  solved (first try), revealed, seconds, puzzle_rating, rating_before/rating_after (null = unrated), created_at
learn_reviews    -- spaced review queue: user, kind, ref (unique together), topic, step (0..3 → 1/3/7/21 days), due_at
learn_user_state -- (user, key) → value: puzzle_rating, rated_attempts, studied:<slug> (epoch secs) (old single-user learn_state copied to CHESS_OWNER)
```

## Testing

All tests require the venv activated and Stockfish binary available:
```bash
source .venv/bin/activate && pytest -v
cd frontend && npm test     # vitest: pure frontend logic (learn/solveLine.ts)
```

Test files use `os.environ["DATABASE_URL"] = "sqlite://"` at module level (before backend imports) to redirect to an in-memory database.

## Hosting & Infrastructure

- **Domain**: chess.azimondia.com (subdomain of azimondia.com)
- **DNS / CDN**: Cloudflare (orange-cloud proxy, SSL/TLS mode: Full Strict)
- **Origin server**: GCP Compute Engine e2-micro (free tier VM)
- **SSL**: Cloudflare Origin Certificate — wildcard `*.azimondia.com` at `/etc/ssl/cloudflare/cert.pem` + `key.pem`
  - Same cert shared by all azimondia.com subdomains (recipes, chess, flight, etc.)
  - Each subdomain gets its own nginx `sites-available/` config file
- **Access**: Cloudflare Access app `azimondia-all` (covers recipes + chess; email + one-time code, 4 allowed emails,
  7-day session) — the app itself has no auth, and `deploy/deploy.sh` takes the site down if the API answers without a login
- **Origin VM**: `instance-20260207-141914` (zone `us-west1-b`, project `azimondia`), Ubuntu 25.10, 1 GB RAM, shared
  with other sites (recipes, readydogrescue, amazonasguide). Reach it with `gcloud compute ssh instance-20260207-141914 --zone us-west1-b`.
- **Deploy (automatic)**: GitHub Actions `.github/workflows/ci-deploy.yml` — every PR to `main` runs backend tests
  (pytest + Stockfish) and frontend tests/lint/build; every push/merge to `main` also deploys: builds the frontend,
  ssh's to the VM as `chess-deploy` (key in secret `DEPLOY_SSH_KEY`, forced to `deploy/ci/ssh-command.sh`, which can
  only run `deploy <sha>` / `disable-site`; the sha must be on GitHub main), then fails and disables the site if the
  public API answers without a Cloudflare Access login. Re-run from the Actions tab (workflow_dispatch).
  Secrets: `DEPLOY_SSH_KEY`, `DEPLOY_HOST` (VM IP — ephemeral: update it if the VM is ever stopped/started),
  `DEPLOY_KNOWN_HOSTS`. VM-side install: `deploy/ci/setup-vm.sh` (re-run it after editing `deploy/ci/*.sh`).
- **Deploy (manual)**: `deploy/deploy.sh` from this machine, for what CI doesn't ship. Flags: `--puzzles` (48 MB
  puzzles-lite DB), `--engines` (lc0 + Maia), `--data` (REPLACE server chess.db + games with local; old DB kept as
  `data/chess.db.bak-*`), `--first` = all three. Both paths end in `deploy/server.sh` on the VM.
- **On the VM**: code `/opt/chess`; `/opt/chess/data/{chess.db,games/,puzzles.sqlite}`; `/opt/chess/engines/{lc0,maia/}`;
  systemd `chess` (user `chess`, `MemoryMax=450M`, env paths in `deploy/chess.service`); nginx `deploy/nginx.conf`
  serves `frontend/dist/` and proxies `/api/` to `/run/chess/chess.sock`.
- **The server's chess.db is the main copy** once deployed with `--data` (phone + desktop both use it); don't
  re-run `--data` unless you mean to overwrite the server's history with the local one.

## Phases (Roadmap)

- **Phase 1** ✅ COMPLETE: Play vs engine + save + post-game analysis + hint + best-reply + openings lessons
- **Phase 2**: Weakness detection across game history, dashboard
- **Phase 3** (in progress): Concept training — Learn course done (topics, Capablanca drills, puzzles, review queue); next: daily trainer using `learn_attempts` + your game mistakes
- **Phase 4**: Chess.com PGN import
