import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { sampleReport } from "../desktop/service.mjs";

test("village navigation follows the ranked mode at both saved and search entry points", async t => {
  const vite = await createServer({ configFile: false, esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, watch: null, ws: false } });
  t.after(() => vite.close());
  const { default: TemporaryPlayer, SavedPlayerHistory } = await vite.ssrLoadModule("/src/TemporaryPlayer.jsx");
  const { default: VillageReport } = await vite.ssrLoadModule("/src/VillageReport.jsx");
  const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));
  const tabLabels = html => [...html.matchAll(/role="tab"[^>]*>([^<]+)/g)].map(match => match[1]);
  const saved = sampleReport();
  const { battleViews, groupTag, week, standings } = saved.raw;
  const tag = battleViews.playerTag;
  const weekly = { groupTag, week, rows: standings, battleViews, seasonId: 1 };
  const personal = { battleViews, fetchedAt: new Date().toISOString(), period: "week", weekStart: week };
  const live = render(TemporaryPlayer, { lookup: { result: { ...personal, weeklyLeaderboard: weekly } } });
  const cached = render(VillageReport, { entry: { tag, payload: saved }, history: createElement("span") });
  assert.deepEqual(tabLabels(live), tabLabels(cached));
  assert.equal(tabLabels(live).length, 7);
  for (const html of [live, cached]) {
    assert.match(html, /role="tab" aria-selected="true"[^>]*>小组流派/);
    assert.match(html, />个人历史</);
  }
  assert.match(live, /正在查询组员/);
  assert.match(cached, /流派占比饼图/);

  for (const legend of [true, false]) {
    const leagueTier = { id: legend ? 105000036 : 105000035, name: legend ? "传奇 I" : "传奇 II" };
    const result = { ...personal, leagueTier, weeklyLeaderboardStatus: "unavailable",
      period: legend ? "retained" : "week", battleViews: { ...battleViews, personalOnly: true } };
    const raw = { ...result, week };
    const search = render(TemporaryPlayer, { lookup: { result } });
    const common = render(VillageReport, { entry: { tag, payload: { raw, report: saved.report } },
      history: createElement(SavedPlayerHistory, { raw, personalHistory: result }) });
    for (const html of [search, common]) {
      assert.deepEqual(tabLabels(html), []);
      assert.match(html, /aria-label="对战方向"/);
      assert.match(html, legend ? /当前全球排名/ : /暂无可查询的本周小组排名/);
      assert.match(html, legend ? /selected="">[^<]+（当前）/ : /value="week" selected="">本周/);
    }
  }
});
