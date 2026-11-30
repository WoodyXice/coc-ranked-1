import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { trophyBandStart, trophyBandSummary } from "../src/trophy-bands.mjs";

const rows = [5000, 5099, 5100, 5101, 5199, 5200, 5400, null].map((trophies, index) =>
  ({ trophies, playerTag: `#P${index}`, playerName: `村庄${index}`, rank: index + 1 }));
const metrics = new Map([
  ["#P0", { strategy: "龙流", strategies: [{ strategy: "龙流", count: 8 }, { strategy: "天女蓝胖", count: 2 }] }],
  ["#P1", { strategy: "龙流" }],
  ["#P3", { strategy: null, strategyStatus: "no-attacks" }],
  ["#P4", { strategy: "天女蓝胖" }],
]);

test("hundred-trophy bands use leaderboard trophies and count each player's common strategy once", () => {
  assert.deepEqual([0, 5099, 5100, 5199, 5200, null, -1, "5100"].map(trophyBandStart),
    [0, 5000, 5100, 5100, 5200, null, null, null]);
  const { bands, minimum, maximum, total, missingCount } = trophyBandSummary(rows, metrics);
  assert.deepEqual([minimum, maximum, total, missingCount], [5000, 5400, 8, 1]);
  assert.deepEqual([...bands.get(5000).strategyCounts], [["龙流", 2]]);
  assert.equal(bands.get(5100).reportCount, 2);
  assert.equal(bands.get(5100).recognizedCount, 1);
  assert.equal(bands.get(5200).reportCount, 0);
});

test("trophy filter distinguishes an uncovered interval, zero observed players, and missing reports", async t => {
  const vite = await createServer({ configFile: false, esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, watch: null, ws: false } });
  t.after(() => vite.close());
  const { default: Filter } = await vite.ssrLoadModule("/src/TrophyBandFilter.jsx");
  const summary = trophyBandSummary(rows, metrics);
  const render = selectedBand => renderToStaticMarkup(createElement(Filter, { summary, selectedBand }));
  assert.match(render(4900), /本次榜单样本未覆盖该杯段/);
  assert.match(render(5300), /本次榜单中该杯段有 0 名玩家/);
  const selected = render(5100);
  assert.match(selected, /5100–5199 杯 · 3 人/);
  assert.match(selected, /天女蓝胖 <b>1 人<\/b>/);
  assert.match(selected, /暂无战报 1 人/);
  assert.match(selected, /暂无已识别流派 1 人/);
  assert.match(selected, /1 人缺分组杯数/);
});
