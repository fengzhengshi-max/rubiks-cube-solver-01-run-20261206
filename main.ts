// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// A Kociemba two-phase solver written from scratch for this entry.
//
// Phase 1 drives the cube into the subgroup G1 (all edges and corners
// oriented, middle-slice edges in the middle slice) using an IDA* search
// over the 18 face turns, guided by Kociemba's two combined pruning
// tables (slice x twist and flip x slice). Phase 2 finishes inside G1
// with the 10 subgroup moves, guided by combined corner-permutation x
// middle-slice and edge-permutation x middle-slice pruning tables.
// Several phase-1 solutions are tried and the shortest combined
// solution wins.
//
// Speed first: the last run of this bounty timed out in final grading,
// so every search is capped by a fixed node budget (work, never the
// clock), which also makes two executions write identical bytes.
// Budgets escalate deterministically if a cube is not solved at the
// first level. Tables are built once at startup by breadth-first
// search; the whole run stays far inside the 60 s wall budget.
//
// Run: node main.ts (Node 22), reads /input/<id>/cube.txt (or
// MAKEFUN_INPUT_DIR), writes /output/<id>/solution.txt (or
// MAKEFUN_OUTPUT_DIR). No network, no clock reads, no environment
// reads beyond the two directory overrides.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B (0..5). A move is face*3 + power: 0 quarter turn,
// 1 half turn, 2 counter-quarter turn. The six face turns below are the
// competition's own published move definitions (kit generator/subject/
// cube.mjs): each lists, per destination cubie, which cubie moves there
// and how its orientation changes.
const FACES = 'URFDLB';
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (Kociemba order U R F D L B, nine each).
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Compose the 18 quarter/half/counter moves from the six face turns:
// applying move m sends cubie cp18[m][to] to position `to`.
const CP18 = []; const CO18 = []; const EP18 = []; const EO18 = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const ncp = new Array(8); const nco = new Array(8);
    const nep = new Array(12); const neo = new Array(12);
    for (let to = 0; to < 8; to++) {
      ncp[to] = cp[BASIC_CP[f][to]];
      nco[to] = (co[BASIC_CP[f][to]] + BASIC_CO[f][to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      nep[to] = ep[BASIC_EP[f][to]];
      neo[to] = (eo[BASIC_EP[f][to]] + BASIC_EO[f][to]) % 2;
    }
    cp = ncp; co = nco; ep = nep; eo = neo;
    CP18.push(cp.slice()); CO18.push(co.slice());
    EP18.push(ep.slice()); EO18.push(eo.slice());
  }
}

// A facelet string (54 letters) as a cubie cube, or null when invalid.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply move m to a cubie cube in place.
function applyMove(c, m) {
  const cp = c.cp; const co = c.co; const ep = c.ep; const eo = c.eo;
  const mcp = CP18[m]; const mco = CO18[m]; const mep = EP18[m]; const meo = EO18[m];
  const ncp = new Array(8); const nco = new Array(8);
  const nep = new Array(12); const neo = new Array(12);
  for (let to = 0; to < 8; to++) {
    ncp[to] = cp[mcp[to]];
    nco[to] = (co[mcp[to]] + mco[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    nep[to] = ep[mep[to]];
    neo[to] = (eo[mep[to]] + meo[to]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 12; k++) {
    BINOM[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}

function twistIdx(co) {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx += co[i] * POW3[6 - i];
  return idx;
}
function twistFromIdx(idx) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = (idx / POW3[6 - i]) | 0;
    idx -= co[i] * POW3[6 - i];
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipIdx(eo) {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = (idx << 1) | eo[i];
  return idx;
}
function flipFromIdx(idx) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = idx & 1;
    idx >>= 1;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}
// Index of the four middle-slice edges' positions among the twelve.
function sliceIdx(ep) {
  let idx = 0; let k = 4;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) { idx += BINOM[11 - i][k]; k--; }
  }
  return idx;
}
function sliceFromIdx(idx) {
  const chosen = new Array(12).fill(false);
  let k = 4;
  for (let i = 0; i < 12; i++) {
    if (k === 0) break;
    const c = BINOM[11 - i][k];
    if (idx >= c) { chosen[i] = true; idx -= c; k--; }
  }
  const ep = new Array(12);
  let mid = 8; let ud = 0;
  for (let i = 0; i < 12; i++) ep[i] = chosen[i] ? mid++ : ud++;
  return ep;
}
// Lehmer-code index of a permutation of 0..n-1.
function permIdx(arr, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIdx(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    out[i] = avail.splice(d, 1)[0];
  }
  return out;
}
const cpIdx = (cp) => permIdx(cp, 8);
const epIdx = (ep) => permIdx(ep.slice(0, 8), 8);
const mIdx = (ep) => permIdx(ep.slice(8).map((v) => v - 8), 4);

// ---------------------------------------------------------------- move tables
// Phase 1 (18 moves): twist 2187, flip 2048, slice 495.
const TWIST_MOVE = new Int16Array(2187 * 18);
const FLIP_MOVE = new Int16Array(2048 * 18);
const SLICE_MOVE = new Int16Array(495 * 18);
for (let t = 0; t < 2187; t++) {
  const co = twistFromIdx(t);
  for (let m = 0; m < 18; m++) {
    const nco = new Array(8);
    for (let to = 0; to < 8; to++) nco[to] = (co[CP18[m][to]] + CO18[m][to]) % 3;
    TWIST_MOVE[t * 18 + m] = twistIdx(nco);
  }
}
for (let f = 0; f < 2048; f++) {
  const eo = flipFromIdx(f);
  for (let m = 0; m < 18; m++) {
    const neo = new Array(12);
    for (let to = 0; to < 12; to++) neo[to] = (eo[EP18[m][to]] + EO18[m][to]) % 2;
    FLIP_MOVE[f * 18 + m] = flipIdx(neo);
  }
}
for (let s = 0; s < 495; s++) {
  const ep = sliceFromIdx(s);
  for (let m = 0; m < 18; m++) {
    const nep = new Array(12);
    for (let to = 0; to < 12; to++) nep[to] = ep[EP18[m][to]];
    SLICE_MOVE[s * 18 + m] = sliceIdx(nep);
  }
}

// Phase 2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (10 moves).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];
const CP_MOVE = new Uint16Array(40320 * 10);
const EP_MOVE = new Uint16Array(40320 * 10);
const M_MOVE = new Int16Array(24 * 10);
for (let c = 0; c < 40320; c++) {
  const cp = permFromIdx(c, 8);
  for (let pi = 0; pi < 10; pi++) {
    const m = P2_MOVES[pi];
    const ncp = new Array(8);
    for (let to = 0; to < 8; to++) ncp[to] = cp[CP18[m][to]];
    CP_MOVE[c * 10 + pi] = permIdx(ncp, 8);
  }
}
for (let e = 0; e < 40320; e++) {
  const ep = permFromIdx(e, 8);
  for (let pi = 0; pi < 10; pi++) {
    const m = P2_MOVES[pi];
    const nep = new Array(8);
    for (let to = 0; to < 8; to++) nep[to] = ep[EP18[m][to]];
    EP_MOVE[e * 10 + pi] = permIdx(nep, 8);
  }
}
for (let mm = 0; mm < 24; mm++) {
  const ep4 = permFromIdx(mm, 4).map((v) => v + 8);
  for (let pi = 0; pi < 10; pi++) {
    const m = P2_MOVES[pi];
    const nep = new Array(4);
    for (let to = 0; to < 4; to++) nep[to] = ep4[EP18[m][to + 8] - 8];
    M_MOVE[mm * 10 + pi] = permIdx(nep, 4);
  }
}

// ---------------------------------------------------------------- pruning tables
function bfsPrun(size, nMoves, step) {
  const prun = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  prun[0] = 0;
  queue[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s] + 1;
    for (let mi = 0; mi < nMoves; mi++) {
      const ns = step(s, mi);
      if (prun[ns] < 0) { prun[ns] = d; queue[tail++] = ns; }
    }
  }
  return prun;
}
const FLIP_SLICE_PRUN = bfsPrun(2048 * 495, 18, (s, m) => {
  const fl = (s / 495) | 0; const sl = s % 495;
  return FLIP_MOVE[fl * 18 + m] * 495 + SLICE_MOVE[sl * 18 + m];
});
const SLICE_TWIST_PRUN = bfsPrun(495 * 2187, 18, (s, m) => {
  const sl = (s / 2187) | 0; const tw = s % 2187;
  return SLICE_MOVE[sl * 18 + m] * 2187 + TWIST_MOVE[tw * 18 + m];
});
const CP_M_PRUN = bfsPrun(40320 * 24, 10, (s, pi) => {
  const cp = (s / 24) | 0; const mm = s % 24;
  return CP_MOVE[cp * 10 + pi] * 24 + M_MOVE[mm * 10 + pi];
});
const EP_M_PRUN = bfsPrun(40320 * 24, 10, (s, pi) => {
  const ep = (s / 24) | 0; const mm = s % 24;
  return EP_MOVE[ep * 10 + pi] * 24 + M_MOVE[mm * 10 + pi];
});

// ---------------------------------------------------------------- search
// Node budgets are the only resource control: fixed work, never the clock.
const BUDGET = Symbol('budget');
let nodes = 0;
let nodeLimit = 0;
function tick() {
  if (++nodes > nodeLimit) throw BUDGET;
}

// Opposite faces, for the canonical-order prune: U/D, R/L, F/B share an
// axis, so "U then D" and "D then U" reach the same state. Forbidding
// the higher-numbered face after the lower one on an axis (U after D is
// kept, D after U is not) removes those duplicate states from the
// search without losing any reachable state.
const OPP = [3, 4, 5, 0, 1, 2];
const MOVE_NAME = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Phase-1 heuristic: the stronger of the two combined pruning tables
// (slice x twist and flip x slice), Kociemba's standard pair.
const h1 = (tw, fl, sl) => Math.max(
  SLICE_TWIST_PRUN[sl * 2187 + tw], FLIP_SLICE_PRUN[fl * 495 + sl]);

// Phase 1: collect up to `maxCollect` solutions at the first depth in
// [minDepth, maxDepth] that yields any (iterative deepening from the
// heuristic), within the node budget (per depth).
function phase1(tw, fl, sl, minDepth, maxDepth, maxCollect, limit) {
  const startH = h1(tw, fl, sl);
  for (let depth = Math.max(minDepth, startH); depth <= maxDepth; depth++) {
    const found = [];
    const seq = [];
    nodes = 0; nodeLimit = limit;
    try {
      dfs1(tw, fl, sl, depth, -1, seq, found, maxCollect);
    } catch (e) { if (e !== BUDGET) throw e; }
    if (found.length > 0) return { sols: found, depth };
  }
  return { sols: [], depth: -1 };
}
function dfs1(tw, fl, sl, depth, lastFace, seq, found, maxCollect) {
  tick();
  const h = h1(tw, fl, sl);
  if (h === 0) { found.push(seq.slice()); return; }
  if (depth <= 0 || h > depth) return;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f > lastFace) continue;
    seq.push(m);
    dfs1(TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m],
      depth - 1, f, seq, found, maxCollect);
    seq.pop();
    if (found.length >= maxCollect) return;
  }
}

// Phase 2: first solution at the minimal depth (IDA*), or null. The node
// budget spans the whole call (all depths), so a small budget screens a
// phase-1 candidate cheaply: deep phase-2 states burn it and are skipped.
function phase2(cp, ep, mm, maxDepth, limit) {
  const startH = Math.max(CP_M_PRUN[cp * 24 + mm], EP_M_PRUN[ep * 24 + mm]);
  nodes = 0; nodeLimit = limit;
  try {
    for (let depth = startH; depth <= maxDepth; depth++) {
      const seq = [];
      if (dfs2(cp, ep, mm, depth, -1, seq)) return seq;
    }
  } catch (e) { if (e !== BUDGET) throw e; }
  return null;
}
function dfs2(cp, ep, mm, depth, lastFace, seq) {
  tick();
  const h = Math.max(CP_M_PRUN[cp * 24 + mm], EP_M_PRUN[ep * 24 + mm]);
  if (h === 0) return true;
  if (depth <= 0 || h > depth) return false;
  for (let pi = 0; pi < 10; pi++) {
    if (P2_FACE[pi] === lastFace) continue;
    if (lastFace >= 0 && OPP[P2_FACE[pi]] === lastFace && P2_FACE[pi] > lastFace) continue;
    seq.push(P2_MOVES[pi]);
    if (dfs2(CP_MOVE[cp * 10 + pi], EP_MOVE[ep * 10 + pi], M_MOVE[mm * 10 + pi],
      depth - 1, P2_FACE[pi], seq)) return true;
    seq.pop();
  }
  return false;
}

// Merge two moves on the same face (powers add mod 4); null when they cancel.
function mergeMoves(a, b) {
  if ((a / 3 | 0) !== (b / 3 | 0)) return null;
  const steps = ((a % 3) + 1) + ((b % 3) + 1);
  const r = steps % 4;
  if (r === 0) return -1; // both vanish
  return ((a / 3) | 0) * 3 + (r - 1);
}

// Solve one cube. Level 0 is the fast pass; higher levels only run when
// level 0 finds nothing at all. Strategy per level: collect many diverse
// phase-1 solutions at the minimal depth, screen each with a small
// phase-2 budget (cheap: a short phase 2 solves fast, a deep one burns
// the budget and is skipped), keep the shortest total; if the best is
// still long, repeat at one deeper phase-1 depth, up to three rounds.
// A big-budget retry of the failures runs only when nothing was found.
function solveCube(start, level) {
  const p1Budget = [1000000, 3000000, 8000000][level];
  const p2Screen = [150000, 300000, 600000][level];
  const p2Big = [700000, 3000000, 8000000][level];
  const maxTry = [20, 20, 32][level];
  const tw = twistIdx(start.co);
  const fl = flipIdx(start.eo);
  const sl = sliceIdx(start.ep);
  const startH = h1(tw, fl, sl);
  let best = null;
  let bestLen = Infinity;

  const combine = (s1, s2) => {
    const seq = s1.slice();
    if (seq.length > 0 && s2.length > 0) {
      const merged = mergeMoves(seq[seq.length - 1], s2[0]);
      if (merged !== null) {
        if (merged === -1) { seq.pop(); seq.push(...s2.slice(1)); }
        else { seq[seq.length - 1] = merged; seq.push(...s2.slice(1)); }
      } else seq.push(...s2);
    } else seq.push(...s2);
    return seq;
  };

  // Run phase 2 on each phase-1 solution with the given budget; collects
  // the failures in `failed` when given. True when the best is good
  // enough to stop the whole cube early.
  const trySolutions = (sols, p2Budget, failed) => {
    for (const s1 of sols) {
      const c = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
      for (const m of s1) applyMove(c, m);
      const s2 = phase2(cpIdx(c.cp), epIdx(c.ep), mIdx(c.ep), 18, p2Budget);
      if (s2 === null) { if (failed) failed.push(s1); continue; }
      const seq = combine(s1, s2);
      if (seq.length < bestLen) { best = seq; bestLen = seq.length; }
      if (bestLen <= 18) return true;
    }
    return false;
  };

  let nextDepth = startH;
  for (let round = 0; round < 4; round++) {
    const p1 = phase1(tw, fl, sl,
      nextDepth, round === 0 ? startH + 6 : nextDepth, maxTry, p1Budget);
    if (p1.sols.length === 0) {
      nextDepth = (round === 0 ? startH + 6 : nextDepth) + 1;
      if (nextDepth > startH + 6) break;
      continue;
    }
    nextDepth = p1.depth + 1;
    const failed = [];
    if (trySolutions(p1.sols, p2Screen, failed)) return best;
    if (bestLen > 21 && failed.length > 0) {
      if (trySolutions(failed.slice(0, 4), p2Big, null)) return best;
    }
    if (bestLen <= 19) return best;
    // Otherwise one deeper phase-1 depth may buy a much shorter phase 2.
  }
  return best;
}

function solveOne(facelets) {
  const cube = cubeFromFacelets(facelets);
  if (cube === null) return null;
  for (let level = 0; level < 3; level++) {
    const sol = solveCube(cube, level);
    if (sol !== null) {
      // Self-check: replay on a fresh copy; a bad replay means a bug,
      // and the answer would score 0 either way, so still return it.
      const check = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
      for (const m of sol) applyMove(check, m);
      if (!isSolved(check)) process.stderr.write('warning: solution failed self-check\n');
      return sol;
    }
  }
  return null;
}

// ---------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const sol = solveOne(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol === null ? '\n' : sol.map(MOVE_NAME).join(' ') + '\n');
}
