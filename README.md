# Undervisited Radar

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/vansouthrace/undervisited-radar/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/vansouthrace/undervisited-radar/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Ranks the under-visited Roblox games most likely to pass 100,000 visits within 30 days of a snapshot.

## How it works

A small logistic regression, fitted on the 12 public practice snapshots, scores every eligible game (under 25,000 visits) from six features:

- **Growth evidence** — the t-statistic of the log-linear growth slope over the game's nonzero daily counts. A steep slope only counts when the fit is tight, so noisy two-day launches get almost no evidence.
- **Level** — log mean daily visits over the last 3 days.
- **Staying power** — favorites share (favorites / visits) and average session length in minutes.
- **Pace** — log of the last-3-day mean divided by the daily visits still needed to reach 100k in 30 days.
- **Headroom** — log of current visits plus a 30-day projection that extrapolates the clamped growth slope, capped at 6x the recent level.

Two spike guards keep one-day wonders out: a game whose peak day sits before the last 3 days and whose recent level is under 60% of that peak never counts as a strong grower, and a game whose peak is inside the last 4 days with the last day under 70% of the peak is never picked. The answer list scales with the number of strong growers (40% of them, at most 10). An empty-week gate — platform drift down among established games plus very few quality growers — answers with an empty list, the only passing answer when nothing breaks out.

## Run it

```sh
node main.ts <snapshot.in> <answer.out>
```

With no arguments it reads the single `*.in` file under `/input` and writes the matching `/output/<id>.out`, as the grader does. Node 22, standard library only, no network. Output is `{"ranked": ["g123", ...]}` with at most 10 eligible game ids, most likely first — or an empty list.

## Practice results

On the 13 public examples the model passes 11: the brief's example scores 1.0, the three nothing-broke-out weeks score 1.0 each, and the other practice weeks score 0.41–0.79. The two misses are quiet weeks (0.25 and 0.30) where the second breakout is a new launch with almost no signal in the snapshot.

## Limits

A few games are flat at the snapshot and only start rising inside the 30 days after it — nothing in the data can predict those, and this model does not try. The forecast is deterministic: the same snapshot always produces the same answer bytes.
