// Undervisited Radar — forecast which under-25k-visit Roblox games will
// pass 100,000 visits within 30 days of the snapshot.
//
// Model: a small logistic regression fitted on the 12 public practice
// snapshots (features standardised with the training means/stds below).
// Per eligible game:
//   t      t-statistic of the log-linear growth slope over nonzero daily
//          counts (a steep slope counts only when the fit is tight)
//   level  log mean daily visits over the last 3 days
//   fav    favorites / visits (staying power)
//   sess   average session length in minutes (staying power)
//   pace   log(last-3-day mean / daily visits still needed for 100k in 30d)
//   head   log(visits + 30-day projection extrapolating the clamped slope,
//          capped at 6x the recent level)
// Two guards keep one-day spikes out of the answer: a game whose peak day
// sits before the last 3 days and whose recent level is under 60% of that
// peak never counts as a "strong grower", and a game whose peak is inside
// the last 4 days with the last day under 70% of the peak is never picked.
// List size scales with the number of strong growers; an empty-week gate
// (platform drift down + very few quality growers) answers [].
//
// Usage: node main.ts [input.in output.out]
// With no args it reads the single *.in file under /input and writes the
// matching /output/<id>.out. Deterministic, stdlib only, no network.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";

// Logistic regression fitted on the 12 public practice snapshots.
const MEANS = [0.1091, 4.6818, 0.0525, 13.8987, -3.364, 9.3136];
const STDS = [4.5316, 1.5892, 0.0298, 7.7481, 1.6219, 1.4975];
const WEIGHTS = [1.1767, 0.6925, 0.4453, 0.209, 0.5685, -0.0644];
const BIAS = -4.95;

const ELIGIBLE_MAX = 25000;
const TARGET = 100000;
const DAYS_AHEAD = 30;
const MAX_PICKS = 10;

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

interface Scored {
  id: string;
  p: number;
  slope: number;
  last3: number;
  fav: number;
  sess: number;
  spike: boolean;
  recentFade: boolean;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

// OLS slope and t-statistic of log(count) on day index, over nonzero days.
function slopeAndT(daily: number[]): [number, number] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < daily.length; i++) {
    if (daily[i] > 0) {
      xs.push(i);
      ys.push(Math.log(daily[i]));
    }
  }
  const n = xs.length;
  if (n < 3) return [0, 0];
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) * (xs[i] - mx);
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  if (sxx === 0) return [0, 0];
  const slope = sxy / sxx;
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const r = ys[i] - (my + slope * (xs[i] - mx));
    rss += r * r;
  }
  const dof = n - 2;
  if (dof <= 0) return [slope, 0];
  const s2 = rss / dof;
  if (s2 <= 0) return [slope, slope > 0 ? 10 : slope < 0 ? -10 : 0];
  const se = Math.sqrt(s2 / sxx);
  if (se === 0) return [slope, 0];
  return [slope, clamp(slope / se, -10, 10)];
}

function scoreGame(g: Game): Scored {
  const d = g.daily_visits;
  const n = d.length;
  const [slope, t] = slopeAndT(d);
  // Mean over the last three days (or fewer if the series is shorter,
  // e.g. the brief's 7-day example still has three).
  const tail = d.slice(-3);
  const last3 = tail.reduce((a, b) => a + b, 0) / tail.length;
  const level = Math.log(Math.max(last3, 1));
  const fav = g.visits > 0 ? g.favorites / g.visits : 0;
  const sess = g.avg_session_min ?? 0;
  const need = Math.max((TARGET - g.visits) / DAYS_AHEAD, 1);
  const pace = Math.log(Math.max(last3, 1) / need);
  // 30-day projection: extrapolate the clamped slope from the recent level.
  const s = clamp(slope, -0.02, 0.2);
  let proj = 0;
  for (let tDay = 1; tDay <= DAYS_AHEAD; tDay++) {
    proj += last3 * Math.exp(s * tDay);
  }
  proj = Math.min(proj, 6 * last3 * DAYS_AHEAD);
  const head = Math.log(Math.max(g.visits + proj, 1));

  const feats = [t, level, fav, sess, pace, head];
  let z = BIAS;
  for (let i = 0; i < feats.length; i++) {
    z += WEIGHTS[i] * ((feats[i] - MEANS[i]) / STDS[i]);
  }
  const p = 1 / (1 + Math.exp(-clamp(z, -30, 30)));

  // Spike guards. `spike` = an old peak that has faded (excluded from the
  // strong-grower count). `recentFade` = a peak inside the last 4 days
  // with the last day already well below it (never picked at all).
  let peak = 0;
  let peakIdx = 0;
  for (let i = 0; i < n; i++) {
    if (d[i] > peak) {
      peak = d[i];
      peakIdx = i;
    }
  }
  const spike = peakIdx < n - 3 && last3 < 0.6 * peak;
  const recentFade = peakIdx >= n - 4 && d[n - 1] < 0.7 * peak;
  return { id: g.id, p, slope, last3, fav, sess, spike, recentFade };
}

function forecast(snapshot: { games: Game[] }): string[] {
  const games = snapshot.games;
  const eligible = games.filter((g) => g.visits < ELIGIBLE_MAX);

  // Platform drift: second-half vs first-half mean daily visits of the
  // established (25k+) games. A falling platform + few quality growers
  // means a week where nothing breaks out: answer [].
  let drift = 1;
  const established = games.filter((g) => g.visits >= ELIGIBLE_MAX);
  if (established.length > 0) {
    const n = established[0].daily_visits.length;
    const h = Math.floor(n / 2);
    let first = 0;
    let second = 0;
    for (const g of established) {
      for (let i = 0; i < h; i++) first += g.daily_visits[i];
      for (let i = h; i < n; i++) second += g.daily_visits[i];
    }
    first /= established.length * h;
    second /= established.length * (n - h);
    drift = first > 0 ? second / first : 1;
  }

  const scored = eligible.map(scoreGame);
  let strong = 0;
  let strongQuality = 0;
  for (const s of scored) {
    if (!s.spike && s.slope > 0.1 && s.last3 > 300) {
      strong++;
      if (s.fav > 0.04 && s.sess > 10) strongQuality++;
    }
  }
  if (drift < 0.97 && strongQuality <= 6) return [];

  const k = Math.max(1, Math.min(MAX_PICKS, Math.round(0.4 * strong)));
  scored.sort((a, b) => b.p - a.p);
  const picks: string[] = [];
  for (const s of scored) {
    if (picks.length >= k) break;
    if (s.recentFade) continue; // fading one-day spike, never pick
    picks.push(s.id);
  }
  return picks;
}

function main(): void {
  let inPath: string;
  let outPath: string;
  if (process.argv.length >= 4) {
    inPath = process.argv[2];
    outPath = process.argv[3];
  } else {
    const inputs = readdirSync("/input").filter((f) => f.endsWith(".in"));
    if (inputs.length !== 1) {
      throw new Error(`expected exactly one *.in file in /input, found ${inputs.length}`);
    }
    inPath = join("/input", inputs[0]);
    const id = basename(inputs[0]).replace(/\.in$/, "");
    mkdirSync("/output", { recursive: true });
    outPath = join("/output", id + ".out");
  }
  const snapshot = JSON.parse(readFileSync(inPath, "utf8"));
  const ranked = forecast(snapshot);
  writeFileSync(outPath, JSON.stringify({ ranked }) + "\n", "utf8");
}

main();
