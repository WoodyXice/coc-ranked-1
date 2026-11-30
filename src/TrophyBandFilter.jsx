import { useId, useMemo, useState } from "react";
import { styleColors } from "./strategy-search.mjs";
import { commonStrategiesByPlayer, leaderboardRangeCoverage, parseLeaderboardRange } from "./trophy-bands.mjs";
import "./trophy-bands.css";

function rangeText(range) {
  if (range.kind === "rank" && range.min === 1) return String(range.max);
  return [range.min, range.max].join("–");
}

function RangeForm({ range, onApply }) {
  const errorId = useId();
  const [kind, setKind] = useState(range.kind);
  const [draft, setDraft] = useState(() => rangeText(range));
  const [error, setError] = useState("");
  const cups = kind === "cups";
  function apply(event) {
    event.preventDefault();
    let next;
    try {
      next = parseLeaderboardRange(kind, draft);
    } catch (invalid) {
      setError(invalid.message);
      return;
    }
    setError("");
    setDraft(rangeText(next));
    onApply(next);
  }
  return <form className="leaderboard-range-control" aria-label="榜单范围筛选" onSubmit={apply}>
    <select aria-label="筛选单位" value={kind} onChange={event => {
      const mode = event.target.value;
      setKind(mode);
      setDraft(mode === range.kind ? rangeText(range) : "");
      setError("");
    }}>
      <option value="rank">名次</option>
      <option value="cups">杯数</option>
    </select>
    <input aria-label="榜单范围" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
      placeholder={cups ? "5400–5500" : "200 或 100–200"}
      title={cups ? "单个杯数查看所在百杯段，范围包含下限、截至上限之前" : "单个名次查看榜单前 N 人，范围包含起止名次"}
      value={draft} onFocus={event => event.target.select()} onChange={event => {
        setDraft(event.target.value);
        setError("");
      }} />
    <button type="submit">应用</button>
    {error && <small id={errorId} role="alert">{error}</small>}
  </form>;
}

export default function LeaderboardRangeControl({ range, onApply }) {
  return <RangeForm key={[range.kind, range.min, range.max].join("-")} range={range} onApply={onApply} />;
}

export function LeaderboardRangeSummary({ rows, filteredRows, range, metricsByTag, trophyScan, frozen = false }) {
  const cups = range.kind === "cups";
  const show = cups || range.min !== 1 || (frozen && filteredRows.length < range.max);
  const coverage = useMemo(() => show && leaderboardRangeCoverage(rows, range), [show, rows, range]);
  const strategies = useMemo(() => show && commonStrategiesByPlayer(filteredRows, metricsByTag),
    [show, filteredRows, metricsByTag]);
  if (!show || (!rows.length && !trophyScan)) return null;
  const scan = cups && !frozen && trophyScan?.minTrophies === range.min ? trophyScan : null;
  const minimum = scan?.lowestTrophies ?? coverage.minimum;
  const atLowerBound = cups && minimum === range.min;
  // A scan starting at rank 1 also covers cup values above the first player.
  const crossedLowerBound = scan?.status === "covered" && Number.isSafeInteger(scan.lowestTrophies)
    && scan.lowestTrophies < range.min;
  const uncovered = !crossedLowerBound && coverage.status === "uncovered";
  const incomplete = !crossedLowerBound && (coverage.status === "partial" || atLowerBound);
  const unit = cups ? "杯" : "名";
  const upper = cups ? range.max - 1 : range.max;
  return <div className="leaderboard-range-summary" role="status">
    <span><strong>{range.min}–{upper} {unit}</strong> · 榜内 {filteredRows.length} 人 / {rows.length} 人</span>
    {uncovered && <span>本次样本未覆盖该{cups ? "杯段" : "名次范围"}</span>}
    {incomplete && !uncovered && <span>部分覆盖 · {coverage.from}–{coverage.to} {unit}</span>}
    {cups && minimum !== null && (incomplete || uncovered) &&
      <span>实收最低 {minimum} 杯{atLowerBound && "，同杯玩家可能仍在榜外"}</span>}
    {scan?.status === "exhausted" && <span>接口未返回下一页</span>}
    {scan?.status === "interrupted" && <span>翻页中断，已保留取得的样本</span>}
    {coverage.missing > 0 && <span>{coverage.missing} 人缺少{cups ? "杯数" : "名次"}</span>}
    {filteredRows.length > 0 && <div className="leaderboard-range-strategies">
      <span>常用流派（按玩家）</span>
      {strategies.countsByUse.map(([strategy, players]) => <span key={strategy} className="leaderboard-range-strategy">
        <i style={{ background: styleColors(strategy).pointColor }} />{strategy} <b>{players} 人</b>
      </span>)}
      {strategies.noReport > 0 && <span>暂无战报 {strategies.noReport} 人</span>}
      {strategies.unrecognized > 0 && <span>暂无已识别流派 {strategies.unrecognized} 人</span>}
    </div>}
  </div>;
}
