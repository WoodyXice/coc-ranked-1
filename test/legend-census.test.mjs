import assert from "node:assert/strict";
import test from "node:test";
import { censusResult, createLegendCensus } from "../desktop/legend-census.mjs";
import { legendDayNumber } from "../insights.mjs";

const noon = Date.parse("2026-11-30T06:00:00Z");

function world({ boards, profiles = {}, opponents = {}, failSurvey = new Set(), calls = [] }) {
  return () => ({
    countries: async () => Object.keys(boards).map(id => ({ id: Number(id) })),
    legendRanking: async id => { calls.push(["board", id]); return boards[id]; },
    player: async tag => {
      calls.push(["profile", tag]);
      const profile = profiles[tag];
      if (!profile) throw Object.assign(new Error("missing"), { status: 404 });
      return { playerTag: tag, playerName: tag, ...profile };
    },
    survey: async tag => {
      calls.push(["survey", tag]);
      if (failSurvey.has(tag)) throw Object.assign(new Error("log"), { status: 404 });
      return { metrics: { strategies: [{ strategy: "龙流", scoredCount: 2, threeStarCount: 1 }], attackCount: 2 }, opponents: opponents[tag] ?? [] };
    },
  });
}

const row = (playerTag, trophies) => ({ playerTag, playerName: playerTag, trophies });

test("census merges country boards, expands thin bands first and profiles new opponents", async () => {
  const calls = [];
  const saved = [];
  const census = createLegendCensus({
    makeSource: world({
      boards: { 1: [row("#A", 5150), row("#B", 5120), row("#C", 4720)], 2: [row("#A", 5150), row("#D", 5130)] },
      opponents: { "#C": ["#E", "#F", "#A"], "#E": ["#G"] },
      profiles: { "#E": { trophies: 4650, legend: true }, "#F": { trophies: 4300, legend: false }, "#G": { trophies: 4610, legend: true } },
      calls,
    }),
    save: value => saved.push(structuredClone(value)), now: () => noon, workers: 1,
  });
  census.start("token", { target: 10 });
  await census.whenIdle();
  const summary = census.summary();
  assert.equal(summary.status, "done");
  assert.deepEqual([summary.known, summary.surveyed, summary.fromRegions, summary.fromOpponents], [6, 6, 4, 2]);
  assert.deepEqual(summary.regions, { total: 2, done: 2, failed: 0 });
  // The lone 4700 player is surveyed before the crowded 5100 band, and its opponents are profiled next.
  const order = calls.filter(([kind]) => kind !== "board").map(([kind, tag]) => `${kind}:${tag}`);
  assert.deepEqual(order.slice(0, 4), ["survey:#C", "profile:#E", "profile:#F", "survey:#E"]);
  assert.ok(!order.includes("profile:#A"));
  assert.equal(calls.filter(([kind, tag]) => kind === "profile" && tag === "#F").length, 1);
  assert.equal(saved.at(-1).status, "done");
  const result = censusResult(saved.at(-1));
  assert.equal(result.players.length, 6);
  assert.deepEqual(result.players.find(([trophies]) => trophies === 4650), [4650, [["龙流", 2, 1]]]);
});

test("census stops at the target and continues the same Legend day from the saved state", async () => {
  let stored;
  const boards = { 1: [row("#A", 5100), row("#B", 5200), row("#C", 5300)] };
  const first = createLegendCensus({ makeSource: world({ boards }), save: value => { stored = structuredClone(value); }, now: () => noon, workers: 1 });
  first.start("token", { target: 2 });
  await first.whenIdle();
  assert.deepEqual([first.summary().status, first.summary().surveyed, first.summary().queued], ["done", 2, 1]);

  const calls = [];
  const second = createLegendCensus({ makeSource: world({ boards, calls }), load: () => stored, save: value => { stored = value; }, now: () => noon, workers: 1 });
  second.start("token", { target: 3 });
  await second.whenIdle();
  assert.equal(second.summary().surveyed, 3);
  assert.deepEqual(calls.map(([kind]) => kind), ["survey"]);

  const nextDay = createLegendCensus({ makeSource: world({ boards }), load: () => stored, now: () => noon + 86_400_000, workers: 1 });
  nextDay.start("token", { target: 3 });
  await nextDay.whenIdle();
  assert.equal(nextDay.summary().day, legendDayNumber(noon) + 1);
  assert.equal(nextDay.summary().surveyed, 3);
});

test("census keeps going past one missing log, stops on a rejected key and at the Legend day change", async () => {
  const boards = { 1: [row("#A", 5100), row("#B", 5200)] };
  const census = createLegendCensus({ makeSource: world({ boards, failSurvey: new Set(["#A"]) }), now: () => noon, workers: 1 });
  census.start("token");
  await census.whenIdle();
  assert.deepEqual([census.summary().status, census.summary().surveyed, census.summary().failed], ["done", 1, 1]);

  const denied = createLegendCensus({ makeSource: () => ({ ...world({ boards })(),
    legendRanking: async () => { throw Object.assign(new Error("密钥无效"), { status: 403 }); } }), now: () => noon, workers: 1 });
  denied.start("token");
  await denied.whenIdle();
  assert.deepEqual([denied.summary().status, denied.summary().error, denied.summary().stopReason], ["stopped", "密钥无效", "error"]);

  let time = noon;
  const late = createLegendCensus({ makeSource: () => ({ ...world({ boards })(),
    survey: async () => { time += 86_400_000; return { metrics: { strategies: [], attackCount: 0 }, opponents: [] }; } }), now: () => time, workers: 1 });
  late.start("token");
  await late.whenIdle();
  assert.deepEqual([late.summary().status, late.summary().stopReason, late.summary().surveyed], ["stopped", "day", 1]);
});

test("census chart rows put sub-styles under 气球冰狗 and 火球拆阵, including older census files", () => {
  const state = { day: 1, regions: { total: 0, done: 0, failed: 0 }, unknown: {}, players: {
    a: { state: "done", source: "region", trophies: 5000, strategies: [
      { strategy: "火球狗球", count: 2, scoredCount: 2, threeStarCount: 1 },
      { strategy: "气球冰狗", count: 1, scoredCount: 1, threeStarCount: 0 },
      { strategy: "其他", scoredCount: 1, threeStarCount: 0 }] },
    b: { state: "queued", source: "opponent", trophies: 4900 },
  } };
  assert.deepEqual(censusResult(state).players, [
    [5000, [["气球冰狗", 3, 1, [["火球狗球", 2, 1], ["气球冰狗", 1, 0]]], ["其他", 1, 0]]],
    [4900],
  ]);
});

test("a fresh census keeps the previous one on show and on disk until the new one completes", async () => {
  let stored, kept = null;
  const archive = { load: () => kept, save: value => { kept = structuredClone(value); }, clear: () => { kept = null; } };
  const boards = { 1: [row("#A", 5100), row("#B", 5200)] };
  const first = createLegendCensus({ makeSource: world({ boards }), save: value => { stored = structuredClone(value); }, archive, now: () => noon, workers: 1 });
  first.start("token", { target: 2 });
  await first.whenIdle();
  const startedAt = first.summary().startedAt;

  // The rerun is stopped by a rejected key: the old census stays, also after a restart.
  const failing = createLegendCensus({ makeSource: () => ({ ...world({ boards })(), countries: async () => { throw Object.assign(new Error("key"), { status: 403 }); } }),
    load: () => stored, save: value => { stored = structuredClone(value); }, archive, now: () => noon + 1000, workers: 1 });
  failing.start("token", { target: 2, fresh: true });
  await failing.whenIdle();
  assert.equal(failing.summary().status, "stopped");
  assert.equal(failing.summary().previous.startedAt, startedAt);
  assert.equal(kept.startedAt, startedAt);
  assert.deepEqual([failing.result().previous, failing.result().surveyed], [true, 2]);

  const resumed = createLegendCensus({ makeSource: world({ boards }), load: () => stored, save: value => { stored = structuredClone(value); },
    archive, now: () => noon + 2000, workers: 1 });
  assert.equal(resumed.result().startedAt, startedAt);
  resumed.start("token", { target: 2 });
  await resumed.whenIdle();
  assert.equal(resumed.summary().status, "done");
  assert.equal(kept, null);
  assert.equal(resumed.summary().previous, undefined);
  assert.notEqual(resumed.result().startedAt, startedAt);
  assert.equal(resumed.result().previous, undefined);
});
