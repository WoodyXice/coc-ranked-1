import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { commonStrategiesByPlayer, filterLeaderboardRows, leaderboardRangeCoverage, parseLeaderboardRange } from "../src/trophy-bands.mjs";

const rows = [5000, 5099, 5100, 5101, 5199, 5200, 5400, null].map((trophies, index) =>
  ({ trophies, playerTag: "#P" + index, rank: index + 1 }));
const metrics = new Map([
  ["#P0", { strategy: "龙流", strategies: [{ strategy: "龙流", count: 8 }, { strategy: "天女蓝胖", count: 2 }] }],
  ["#P1", { strategy: "龙流" }],
  ["#P3", { strategy: null, strategyStatus: "no-attacks" }],
  ["#P4", { strategy: "天女蓝胖" }],
]);

test("rank ranges include both bounds; a single rank retains top N", () => {
  assert.deepEqual(parseLeaderboardRange("rank", "２００"), { kind: "rank", min: 1, max: 200 });
  const range = { kind: "rank", min: 100, max: 200 };
  for (const text of ["100-200", " １００ — ２００ ", "100～200", "100至200"])
    assert.deepEqual(parseLeaderboardRange("rank", text), range);
  const sparse = [99, 100, 180, 200, 201].map(rank => ({ rank }));
  assert.deepEqual(filterLeaderboardRows(sparse, range).map(row => row.rank), [100, 180, 200]);
  assert.deepEqual(filterLeaderboardRows(sparse, parseLeaderboardRange("rank", "100-100")), [{ rank: 100 }]);
});

test("cup ranges exclude the upper bound; a single cup selects its hundred-cup band", () => {
  const band = { kind: "cups", min: 5100, max: 5200 };
  assert.deepEqual(parseLeaderboardRange("cups", " ５１９９ "), band);
  assert.deepEqual(parseLeaderboardRange("cups", "5100–5200"), band);
  assert.deepEqual(filterLeaderboardRows(rows, band).map(row => row.trophies), [5100, 5101, 5199]);
  assert.equal(filterLeaderboardRows(rows, parseLeaderboardRange("cups", "0–5001")).length, 1);
  for (const value of ["", "3-2", "-8", "1.0", "2e1", "1-2-3", "9007199254740993"]) {
    assert.throws(() => parseLeaderboardRange("rank", value));
    assert.throws(() => parseLeaderboardRange("cups", value));
  }
  assert.throws(() => parseLeaderboardRange("rank", "0"));
  assert.throws(() => parseLeaderboardRange("cups", "5100-5100"));
  assert.throws(() => parseLeaderboardRange("cups", String(Number.MAX_SAFE_INTEGER)));
});

test("common strategy counts each player once and separates unrecognized reports from uncollected reports", () => {
  assert.deepEqual(commonStrategiesByPlayer(rows, metrics), {
    countsByUse: [["龙流", 2], ["天女蓝胖", 1]], noReport: 4, unrecognized: 1,
  });
  assert.equal(leaderboardRangeCoverage(rows, parseLeaderboardRange("cups", "5300")).status, "within");
  assert.equal(leaderboardRangeCoverage(rows, parseLeaderboardRange("cups", "4000")).status, "uncovered");
});

test("range summary explains sample boundaries, incomplete snapshots, missing reports, and tied last players", async t => {
  const vite = await createServer({ configFile: false, esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, watch: null, ws: false } });
  t.after(() => vite.close());
  const { default: Control, LeaderboardRangeSummary: Summary } = await vite.ssrLoadModule("/src/TrophyBandFilter.jsx");
  const render = (source, range, extra = {}) => renderToStaticMarkup(createElement(Summary, {
    rows: source, filteredRows: filterLeaderboardRows(source, range), range, metricsByTag: metrics, ...extra,
  }));
  const sample = Array.from({ length: 200 }, (_, i) => ({ rank: i + 1, playerTag: "#P" + i,
    trophies: i < 125 ? 6044 - i : 5499 - Math.floor((i - 125) * 53 / 74) }));
  const range = parseLeaderboardRange("cups", "5400-5500");
  const summary = render(sample, range, { trophyScan: { minTrophies: 5400, lowestTrophies: 5446, status: "exhausted" } });
  assert.match(summary, /5400–5499 杯/);
  assert.match(summary, /榜内 75 人 \/ 200 人/);
  assert.match(summary, /部分覆盖 · 5446–5499 杯/);
  assert.match(summary, /实收最低 5446 杯/);
  assert.match(summary, /接口未返回下一页/);
  assert.match(render(sample, parseLeaderboardRange("rank", "201–300")), /本次样本未覆盖该名次范围/);
  assert.match(render(sample, parseLeaderboardRange("rank", "300"), { frozen: true }), /部分覆盖 · 1–200 名/);
  const tied = render([...sample, { trophies: 5400 }], range, { trophyScan: { minTrophies: 5400, lowestTrophies: 5400, status: "exhausted" } });
  assert.match(tied, /同杯玩家可能仍在榜外/);
  const crossed = render([...sample, { trophies: 5399 }], range, { trophyScan: { minTrophies: 5400, lowestTrophies: 5399, status: "covered" } });
  assert.doesNotMatch(crossed, /部分覆盖|同杯玩家/);
  assert.doesNotMatch(crossed, /接口未返回下一页/);
  const fromTop = minTrophies => render(sample, parseLeaderboardRange("cups", String(minTrophies)),
    { trophyScan: { minTrophies, lowestTrophies: 5446, status: "covered" } });
  assert.match(fromTop(6000), /榜内 45 人/);
  assert.match(fromTop(6100), /榜内 0 人/);
  assert.doesNotMatch(fromTop(6000) + fromTop(6100), /部分覆盖|样本未覆盖/);
  const interrupted = render(sample, range, { trophyScan: { minTrophies: 5400, lowestTrophies: 5446, status: "interrupted" } });
  assert.match(interrupted, /翻页中断/);
  assert.match(render(rows, parseLeaderboardRange("cups", "5300")), /榜内 0 人/);
  assert.match(render(rows, parseLeaderboardRange("cups", "4900")), /本次样本未覆盖该杯段/);
  const selected = render(rows, parseLeaderboardRange("cups", "5100"));
  assert.match(selected, /天女蓝胖 <b>1 人<\/b>/);
  assert.match(selected, /暂无战报 1 人/);
  assert.match(selected, /暂无已识别流派 1 人/);
  assert.match(selected, /1 人缺少杯数/);
  assert.equal(render(rows, parseLeaderboardRange("rank", "8")), "");
  const control = renderToStaticMarkup(createElement(Control, { range: parseLeaderboardRange("rank", "200") }));
  assert.match(control, /aria-label="榜单范围"/);
  assert.match(control, /value="200"/);
  assert.doesNotMatch(control, /role="alert"/);
});
