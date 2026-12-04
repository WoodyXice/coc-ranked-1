import { useEffect, useRef, useState } from "react";
import { legendDayNumber } from "../insights.mjs";
import { formatTime } from "./battle-time.mjs";
import { TrophyBandPanel } from "./TrophyBandStrategies.jsx";
import "./ranked-overview.css";

const count = new Intl.NumberFormat("zh-CN");
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 0 });

const stopReasons = {
  user: "已停止，可继续收集。",
  day: "已过北京时间 13:00，本联赛日的收集到此结束。",
  interrupted: "上次收集在程序关闭时中断，可继续收集。",
};

function statusText(summary, today, remaining) {
  if (!summary) return "还没有收集过。点「开始收集」：先合并各国家和地区的传奇 I 榜，再顺着对战对手扩散。";
  if (summary.status === "running") return summary.regions.total !== null && summary.regions.done + summary.regions.failed < summary.regions.total
    ? "正在合并各国家和地区的传奇 I 榜…"
    : summary.known >= summary.target
      ? `已找到 ${count.format(summary.known)} 名传奇 I，不再找新玩家。正在逐个读取他们的对战日志来统计流派，饼图要靠这一步${remaining}。`
      : `正在读取对战日志，并顺着对手找更多传奇 I（已找到 ${count.format(summary.known)} / ${count.format(summary.target)}）${remaining}。`;
  if (summary.day !== today) return "这是上一联赛日的结果。开始收集会建立今天的新统计。";
  if (summary.status === "done") return summary.surveyed >= summary.target ? "已达到目标人数。" : "已找不到更多可扩散的传奇 I 玩家。";
  return summary.error || stopReasons[summary.stopReason] || "已停止。";
}

export default function LegendCensus({ hasDeveloperToken, accountLoading, onOpenVillages }) {
  const api = window.cocApp;
  const [summary, setSummary] = useState(null);
  const [result, setResult] = useState(null);
  const [target, setTarget] = useState("10000");
  const [error, setError] = useState("");
  const [today, setToday] = useState(() => legendDayNumber(Date.now()));
  const wasRunning = useRef(false);
  const pace = useRef(null);

  async function loadResult() {
    try { setResult(await api.censusResult()); } catch (failure) { setError(failure.message); }
  }

  useEffect(() => {
    if (typeof api?.censusSummary !== "function") return;
    void api.censusSummary().then(setSummary, failure => setError(failure.message));
    void loadResult();
    return api.onCensusProgress(next => setSummary(next));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Charts stay fixed while collecting; they change when a run ends or on 「刷新图表」.
  useEffect(() => {
    const running = summary?.status === "running";
    if (wasRunning.current && !running) void loadResult();
    wasRunning.current = running;
    setToday(legendDayNumber(Date.now()));
  }, [summary?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const chartPlayers = result?.players.length ?? 0;
  const chartReported = result?.surveyed ?? 0;
  const running = summary?.status === "running";
  const resumable = summary && summary.day === today && summary.status !== "done";
  const enabled = hasDeveloperToken && !accountLoading;

  async function start(fresh = false) {
    const goal = Number(target.trim().normalize("NFKC"));
    if (!Number.isSafeInteger(goal) || goal < 1) { setError("目标人数须为正整数。"); return; }
    setError("");
    try { setSummary(await api.startCensus({ target: goal, fresh })); } catch (failure) { setError(failure.message); }
  }

  async function stop() {
    try { setSummary(await api.stopCensus()); } catch (failure) { setError(failure.message); }
  }

  // Survey rate seen by this page, for a rough remaining-time hint.
  let remaining = "";
  if (running && summary.surveyed < summary.target) {
    const time = Date.now();
    if (!pace.current || pace.current.surveyed > summary.surveyed) pace.current = { time, surveyed: summary.surveyed };
    const rate = (summary.surveyed - pace.current.surveyed) / ((time - pace.current.time) / 60_000);
    if (time - pace.current.time > 30_000 && rate > 0) {
      remaining = `，按当前速度约每分钟 ${count.format(Math.round(rate))} 人，还需约 ${count.format(Math.ceil((summary.target - summary.surveyed) / rate))} 分钟`;
    }
  }
  const regions = summary?.regions;
  return <section className="ranked-overview legend-census" aria-label="传奇 I 普查">
    <header className="overview-header"><div>
      <h2>传奇 I 普查</h2>
      <p>官方全球榜只返回前 200 名。这里合并各国家和地区榜，再沿近两个联赛日的对战对手补齐中低杯段，每个联赛日一份。</p>
    </div><div className="overview-tools">
      <label className="census-target">目标 <input aria-label="目标人数" inputMode="numeric" value={target} disabled={running}
        onFocus={event => event.target.select()} onChange={event => setTarget(event.target.value)} /> 人</label>
      {running ? <button type="button" onClick={stop}>停止</button> : <>
        <button type="button" disabled={!enabled} onClick={() => start(false)}>{resumable ? "继续收集" : "开始收集"}</button>
        {summary && <button type="button" disabled={!enabled} onClick={() => start(true)}
          title="从头建立新的普查。新普查完整收完前，旧数据和图表保留">重新普查</button>}
      </>}
    </div></header>

    {!accountLoading && !hasDeveloperToken && <div className="overview-status" role="status">普查需要开发者 API 令牌。
      {onOpenVillages && <button type="button" onClick={onOpenVillages}>管理村庄与令牌</button>}</div>}
    {error && <p className="overview-status" role="alert">{error}</p>}
    <p className="overview-status" role="status">{statusText(summary, today, remaining)}</p>
    {summary?.previous && <p className="overview-status">新普查完整收完前，保留上一份普查（开始于 <time dateTime={summary.previous.startedAt}>
      {formatTime(summary.previous.startedAt)}</time>，{count.format(summary.previous.surveyed)} 人有战报），图表仍显示它；收完后自动替换。</p>}

    {summary && <dl className="census-progress">
      <div><dt>国家和地区榜</dt><dd>{regions.total === null ? "—" : `${count.format(regions.done)} / ${count.format(regions.total)}`}
        {regions.failed > 0 && <small>{count.format(regions.failed)} 个失败</small>}</dd></div>
      <div><dt>已读战报（目标）</dt><dd>{count.format(summary.surveyed)} / {count.format(summary.target)}
        <small>{percent.format(Math.min(1, summary.surveyed / summary.target))}{summary.failed > 0 && ` · ${count.format(summary.failed)} 人日志暂缺`}</small></dd></div>
      <div><dt>已找到传奇 I</dt><dd>{count.format(summary.known)}
        <small>地区榜 {count.format(summary.fromRegions)} · 对手扩散 {count.format(summary.fromOpponents)}</small></dd></div>
      <div><dt>待确认对手</dt><dd>{count.format(summary.unknown)}</dd></div>
      <div><dt>开始于</dt><dd><time dateTime={summary.startedAt}>{formatTime(summary.startedAt)}</time>
        {summary.updatedAt && <small>保存于 {formatTime(summary.updatedAt)}</small>}</dd></div>
    </dl>}

    <TrophyBandPanel census players={result?.players} label="普查的杯数段流派分布" description={<>{result?.previous && "上一份普查 · "}{result?.players.length
      ? `图表含 ${count.format(chartPlayers)} 名传奇 I，其中 ${count.format(chartReported)} 人有战报 · 只计有星数的进攻，「其他」为未归入任何流派的进攻`
      : "收集完成后在这里生成图表。"}{running && " · 收集中图表不变，点「刷新图表」查看当前进度"}</>}
      tools={<button type="button" disabled={!summary} onClick={loadResult}>刷新图表</button>} />
  </section>;
}
