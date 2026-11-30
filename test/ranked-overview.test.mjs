import assert from "node:assert/strict";
import test from "node:test";
import { Children, createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { legendStrategyLeaderboard } from "../insights.mjs";

function checkSiblingKeys(element) {
  const children = Children.toArray(element.props.children).filter(isValidElement);
  const keys = new Set();
  for (const child of children) {
    assert.ok(!keys.has(child.key), `duplicate React sibling key: ${child.key}`);
    keys.add(child.key);
    checkSiblingKeys(child);
  }
}

test("the overview keeps its network and strategy chart distinct as leaderboard samples arrive", async t => {
  const vite = await createServer({
    configFile: false, esbuild: { jsx: "automatic" }, optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  t.after(() => vite.close());
  const { default: RankedOverview } = await vite.ssrLoadModule("/src/RankedOverview.jsx");

  function CheckedOverview(props) {
    // Keys are consumed during reconciliation and aren't present in the finished HTML.
    const overview = RankedOverview(props);
    checkSiblingKeys(overview);
    return overview;
  }

  const rows = ["#P0", "#P1"].map((playerTag, i) => ({ playerTag, playerName: playerTag, rank: i + 1 }));
  const metrics = { strategies: [{ strategy: "龙流", count: 2, scoredCount: 2, threeStarCount: 1 }] };
  for (const [limit, received] of [[200, 0], [200, 1], [200, 2], [1000, 2]]) {
    const metricsByTag = new Map(rows.slice(0, received).map(row => [row.playerTag, metrics]));
    const html = renderToStaticMarkup(createElement(CheckedOverview, {
      rows, limit, chartScope: `global:${limit}:20000`, board: { data: { hasTierData: true } }, enabled: true,
      metricsByTag, metricStatuses: metricsByTag, strategies: legendStrategyLeaderboard(rows, metricsByTag),
    }));
    assert.equal(html.split('aria-label="玩家与流派关系图"').length - 1, 1);
    assert.equal(html.split('aria-label="流派统计"').length - 1, received ? 1 : 0);
  }

  const metricsByTag = new Map(rows.map(({ playerTag }, index) => [playerTag, {
    ...metrics, threeStarRate: index ? 0.5 : 1, attackCount: 2, averageDailyNet: index ? 30 : 60, completedDays: 1,
  }]));
  const filteredRows = rows.slice(1);
  const selected = { rows, filteredRows, scoped: true, coverageLabel: "本杯段战报", limit: 2, chartScope: "reset:5100",
    board: { data: { hasTierData: true, resetAt: "2026-11-30T05:30:00.000Z" } }, enabled: true,
    metricsByTag, metricStatuses: metricsByTag, strategies: legendStrategyLeaderboard(filteredRows, metricsByTag) };
  const html = renderToStaticMarkup(createElement(CheckedOverview, selected));
  assert.match(html, /前两个已结束联赛日/);
  assert.match(html, /榜单实收 2 人/);
  assert.match(html, /本杯段战报 1 \/ 1 人/);
  assert.match(html, />50%<\/strong>/);
  assert.match(html, />\+30<\/strong>/);
  assert.doesNotMatch(html, /#P0/);
  const empty = renderToStaticMarkup(createElement(CheckedOverview, { ...selected, filteredRows: [], strategies: [] }));
  assert.doesNotMatch(empty, /overview-readings|aria-label="玩家与流派关系图"/);
});
