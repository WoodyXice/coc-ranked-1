import { useId, useState } from "react";
import { styleColors } from "./strategy-search.mjs";
import { trophyBandStart } from "./trophy-bands.mjs";
import "./trophy-bands.css";

const format = new Intl.NumberFormat("zh-CN");
const bandLabel = lower => `${lower}–${lower + 99} 杯`;

function outsideSample(summary, lower) {
  return summary.minimum === null || lower + 99 < summary.minimum || lower > summary.maximum;
}

export default function TrophyBandFilter({ summary, selectedBand, onSelectBand, baselineControl, basisLabel = "当前杯数" }) {
  const selectId = useId();
  const [custom, setCustom] = useState(false);
  if (!summary.total && !baselineControl) return null;
  const band = summary.bands.get(selectedBand);
  const choices = new Set([5000, 5100, 5200, ...summary.bands.keys()]);
  if (selectedBand !== null) choices.add(selectedBand);
  const starts = [...choices].sort((a, b) => a - b);
  const strategyCounts = [...(band?.strategyCounts ?? [])].sort(([left, leftCount], [right, rightCount]) =>
    rightCount - leftCount || left.localeCompare(right, "zh-CN"));

  return <section className="trophy-bands" aria-label="杯段分布">
    <div className="trophy-band-controls">
      {baselineControl}
      <label htmlFor={selectId}>杯段</label>
      <select id={selectId} value={custom ? "custom" : selectedBand ?? ""} onChange={event => {
        const value = event.target.value;
        setCustom(value === "custom");
        if (value !== "custom") onSelectBand(value === "" ? null : Number(value));
      }}>
        <option value="">全部杯段 · {format.format(summary.total)} 人</option>
        {starts.map(lower => <option key={lower} value={lower}>{bandLabel(lower)} · {outsideSample(summary, lower)
          ? "样本未覆盖" : `${format.format(summary.bands.get(lower)?.playerCount ?? 0)} 人`}</option>)}
        <option value="custom">输入其他杯数…</option>
      </select>
      {custom && <form className="trophy-band-custom" onSubmit={event => {
        event.preventDefault();
        const lower = trophyBandStart(event.currentTarget.elements.trophies.valueAsNumber);
        if (lower !== null) { onSelectBand(lower); setCustom(false); }
      }}>
        <input type="number" required min="0" max={Number.MAX_SAFE_INTEGER - 99} step="1" name="trophies"
          aria-label="杯数" placeholder="输入杯数" autoFocus />
        <button type="submit">查看杯段</button>
      </form>}
      <span>{basisLabel} · 仅统计榜内样本{summary.minimum !== null && ` · 实收 ${format.format(summary.minimum)}–${format.format(summary.maximum)} 杯`}
        {summary.missingCount > 0 && ` · ${format.format(summary.missingCount)} 人缺分组杯数`}</span>
    </div>
    {selectedBand !== null && <div className="trophy-band-results" role="status">
      {band ? <>
        <span>常用流派（按玩家）</span>
        {strategyCounts.map(([strategy, players]) => <span className="trophy-band-strategy" key={strategy}>
          <i style={{ background: styleColors(strategy).pointColor }} />{strategy} <b>{format.format(players)} 人</b>
        </span>)}
        {band.reportCount < band.playerCount && <span>暂无战报 {format.format(band.playerCount - band.reportCount)} 人</span>}
        {band.recognizedCount < band.reportCount && <span>暂无已识别流派 {format.format(band.reportCount - band.recognizedCount)} 人</span>}
      </> : <span>{outsideSample(summary, selectedBand)
        ? "本次榜单样本未覆盖该杯段。" : "本次榜单中该杯段有 0 名玩家。"}</span>}
    </div>}
  </section>;
}
