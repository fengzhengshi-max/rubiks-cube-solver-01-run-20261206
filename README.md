# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/fengzhengshi-max/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/fengzhengshi-max/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A fast Kociemba two-phase Rubik's Cube solver. One run answers all ten cubes of a set in about five seconds on a single CPU, well inside the 60-second wall budget: the practice set scores **605,154** (10/10 answered, every solution verified by replay), against the house baseline's 564,967.

The solver is written from scratch in a single `main.ts` (Node 22, no dependencies, no network). Phase 1 drives the cube into the subgroup G1 with an IDA* search over the 18 face turns, guided by Kociemba's two combined pruning tables (slice × twist and flip × slice). Phase 2 finishes inside G1 with the 10 subgroup moves, guided by combined corner-permutation × middle-slice and edge-permutation × middle-slice pruning tables. Several diverse phase-1 solutions are tried at the minimal depth and one deeper, and the shortest combined solution wins.

Speed is a design goal, not an afterthought: the previous run of this bounty timed out in final grading, so every search is capped by a fixed node budget — work, never the clock — which also makes two executions write byte-identical answers. Opposite-face moves are canonicalised (U then D reaches the same state as D then U) so the search never wastes nodes on duplicate states. Pruning tables are built once at startup by breadth-first search; the whole program is deterministic and reads nothing outside `/input` and `/bot`.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` for each instance and writes `/output/<id>/solution.txt` (moves separated by spaces, half-turn metric). Run it twice and the outputs are byte for byte identical.

## Practice score

| instance | moves | par | points |
|----------|-------|-----|--------|
| i001 | 21 | 16 | 664,399 |
| i002 | 22 | 14 | 523,967 |
| i003 | 22 | 15 | 571,901 |
| i004 | 22 | 14 | 523,967 |
| i005 | 19 | 16 | 767,313 |
| i006 | 22 | 14 | 523,967 |
| i007 | 23 | 16 | 587,146 |
| i008 | 19 | 15 | 698,615 |
| i009 | 20 | 15 | 650,000 |
| i010 | 23 | 15 | 540,265 |

Total **605,154** of 1,000,000, graded with the kit's own `grade-local` (both executions ~4.9 s of the 60 s budget).

---

<sub>Entered on [make.fun](https://make.fun/?ref=cgq1ed20&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
