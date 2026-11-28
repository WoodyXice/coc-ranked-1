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
});
