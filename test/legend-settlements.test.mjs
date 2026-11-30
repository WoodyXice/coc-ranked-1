import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLegendSettlements } from "../desktop/legend-settlements.mjs";
import { createLegendMetricsCollector } from "../desktop/service.mjs";
import { legendDayNumber } from "../insights.mjs";

const start = Date.parse("2026-11-30T05:30:00Z");
const day = legendDayNumber(start);
const dayMs = 86_400_000;
const region = 32000056;
function board(location, limit, tags) {
  return { location, requestedLimit: limit, hasTierData: true, paginationInterrupted: false,
    rows: tags.map((playerTag, index) => ({ playerTag, rank: index + 1, trophies: 5399 - index })) };
}

test("13:30 captures global and selected region once, shares completed-day samples, and restores dropped players offline", async t => {
  const dir = await mkdtemp(join(tmpdir(), "coc-settlement-"));
  const file = join(dir, "board.db");
  let time = start - 1;
  const scopes = [], seen = [];
  const open = () => createLegendSettlements({
    file, generation: "same", now: () => time, getToken: () => "fixture",
    fetchBoard: async ({ location, limit }) => {
      scopes.push([location, limit]);
      return board(location, limit, location === "global" ? ["#AA", "#BB"] : ["#AA", "#CC"]);
    },
    makeCollector: (_token, cutoff) => {
      assert.equal(cutoff.toISOString(), "2026-11-30T04:59:59.999Z");
      return async (tag, archive) => {
        seen.push(tag);
        assert.equal(archive[0], tag);
        assert.equal(archive[1], Number(cutoff));
        return { attackCount: 2 };
      };
    },
    readHistory: (tag, cutoff) => [tag, cutoff],
  });
  let cache = open();
  t.after(async () => { cache.close(); await rm(dir, { recursive: true, force: true }); });
  cache.remember("global", 850);
  cache.read({ location: region, register: true });
  await cache.tick();
  assert.equal(scopes.length, 0);
  time = start + 1000;
  await cache.tick();
  assert.deepEqual(scopes, [["global", 850], [region, 200]]);
  assert.deepEqual(seen.sort(), ["#AA", "#BB", "#CC"]);
  const found = cache.read({ day: "today" });
  assert.equal(found.board.resetAt, "2026-11-30T05:30:00.000Z");
  assert.equal(found.board.fetchedAt, "2026-11-30T05:30:01.000Z");
  assert.equal(found.board.collecting, false);
  assert.deepEqual(found.board.cachedMetrics.map(m => [m.playerTag, m.metrics.attackCount]), [["#AA",2],["#BB",2]]);
  assert.equal(cache.read({ day, revision: found.revision }).unchanged, true);
  cache.remember("global", 1);
  await cache.tick();
  assert.equal(scopes.length, 2);
  cache.close();
  cache = open();
  time = start + dayMs + 6 * 60_000;
  await cache.tick();
  assert.equal(cache.read({ day: "today" }).board, null);
  const historical = cache.read({ day });
  assert.deepEqual(historical.board.rows, found.board.rows);
  assert.equal(historical.board.requestedLimit, 850);
  assert.deepEqual(historical.days.map(d => d.day), [day]);
  assert.deepEqual(cache.read({ day, location: region }).board.rows.map(row => row.playerTag), ["#AA", "#CC"]);
  assert.equal(scopes.length, 2);
  time = start + 7 * dayMs;
  assert.deepEqual(cache.read({ day }).days, []);
  assert.equal(cache.read({ day }).board, null);
});

test("incomplete live pages retry within the window and failed player metrics retry without replacing the roster", async t => {
  let time = start, requests = 0, metrics = 0, token = "";
  const cache = createLegendSettlements({
    file: ":memory:", generation: "one", now: () => time, getToken: () => token,
    fetchBoard: async ({ location, limit }) => ({ ...board(location, limit, ["#AA"]), paginationInterrupted: ++requests === 1 }),
    makeCollector: () => async () => { if (++metrics === 1) throw new Error("offline"); return { attackCount: 0 }; },
  });
  t.after(cache.close);
  await cache.tick();
  assert.equal(requests, 0);
  token = "fixture";
  await cache.tick();
  assert.equal(cache.read({ day }).board, null);
  time += 15_000;
  await cache.tick();
  const partial = cache.read({ day });
  assert.equal(partial.board.collecting, true);
  assert.deepEqual(partial.board.cachedMetrics, []);
  await cache.tick();
  assert.equal(metrics, 1);
  time += 15_000;
  await cache.tick();
  const finished = cache.read({ day, revision: partial.revision });
  assert.equal(finished.board.collecting, false);
  assert.equal(finished.board.cachedMetrics[0].metrics.attackCount, 0);
  assert.equal(requests, 2);
});

test("late rankings, prior credentials, and closed stores discard in-flight work", async t => {
  let time = start, waiting;
  const cache = createLegendSettlements({
    file: ":memory:", generation: "old", now: () => time, getToken: () => "fixture",
    fetchBoard: ({ location, limit }) => new Promise(resolve => { waiting = () => resolve(board(location, limit, ["#AA"])); }),
    makeCollector: () => () => assert.fail("late sample"),
  });
  t.after(cache.close);
  for (const change of [
    () => { time = start + 5 * 60_000; },
    () => cache.reset("new"),
  ]) {
    time = start;
    cache.reset("test");
    const pending = cache.tick();
    await Promise.resolve();
    change();
    waiting();
    await pending;
    assert.equal(cache.read({ day }).board, null);
  }
  time = start + 16_000;
  const closing = cache.tick();
  await Promise.resolve();
  cache.close();
  waiting();
  await closing;
});

test("settlement metrics include the last two complete league days and exclude attacks at or after the 13:00 reset", async t => {
  const rows = [
    ["20261128T045959.000Z", 1], ["20261128T050000.000Z", 3], ["20261130T045959.000Z", 2],
    ["20261130T050000.000Z", 3], ["20261130T052900.000Z", 3],
  ].map(([battleTimestamp, stars]) => ({ battleTimestamp, stars, battleType: "legend", attack: true, opponentPlayerTag: "#BB",
    destructionPercentage: stars === 3 ? 100 : 85, armyShareCode: "u8x8" }));
  t.mock.method(globalThis, "fetch", async () => Response.json({ items: rows }));
  const collect = createLegendMetricsCollector("fixture", new Date("2026-11-30T04:59:59.999Z"));
  const metrics = await collect("#AA");
  assert.equal(metrics.attackCount, 2);
  assert.equal(metrics.threeStarRate, 0.5);
  assert.equal(metrics.strategyCount, 2);
});

test("resuming on the next date starts the new sample without waiting for yesterday's pending fetch", async t => {
  let time = start, finishFirst;
  const cache = createLegendSettlements({
    file: ":memory:", generation: "same", now: () => time, getToken: () => "fixture",
    fetchBoard: async ({ location, limit }) => {
      if (time === start) return new Promise(resolve => { finishFirst = () => resolve(board(location, limit, ["#OLD"])); });
      return board(location, limit, []);
    },
  });
  t.after(cache.close);
  const first = cache.tick();
  await Promise.resolve();
  time += dayMs;
  await cache.tick();
  finishFirst();
  await first;
  assert.equal(cache.read({ day }).board, null);
  const today = cache.read({ day: "today" });
  assert.deepEqual(today.board.rows, []);
  assert.equal(today.board.collecting, false);
  assert.deepEqual(today.days.map(row => row.day), [day + 1]);
});
