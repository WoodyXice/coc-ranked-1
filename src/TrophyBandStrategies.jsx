import { useEffect, useMemo, useState } from "react";
import { compactStrategies, expandStrategies, legendTrophyBandStrategies, strategiesWithOther } from "../insights.mjs";
import { formatTime } from "./battle-time.mjs";
import StrategyPie from "./StrategyPie.jsx";
import { styleColors } from "./strategy-search.mjs";

const widths = [50, 100, 200];
const thinSample = 5;
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const count = new Intl.NumberFormat("zh-CN");

function storageKey(scope) {
  return `coc-ranked:trophy-bands:${scope}`;
}

function readSnapshot(scope) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(scope)));
    return Number.isInteger(saved?.day) && Array.isArray(saved.players) ? saved : null;
  } catch { return null; }
}

// One compact entry per board row: [trophies] or [trophies, compactStrategies(...)].
function takeSnapshot(rows, metricsByTag, day) {
  const players = [];
  for (const { playerTag, trophies } of rows) {
    if (!Number.isFinite(trophies)) continue;
    const metrics = metricsByTag.get(playerTag);
    players.push(metrics ? [trophies, compactStrategies(strategiesWithOther(metrics))] : [trophies]);
  }
  return { day, takenAt: new Date().toISOString(), playerCount: rows.length, reportedCount: metricsByTag.size, players };
}

export function compactBands(players, width, maxSlices = 7) {
  const rows = [];
  const metrics = new Map();
  players.forEach(([trophies, strategies], index) => {
    const playerTag = String(index);
    rows.push({ playerTag, trophies });
    if (strategies) metrics.set(playerTag, { strategies: expandStrategies(strategies) });
  });
  return legendTrophyBandStrategies(rows, metrics, { width, maxSlices });
}

function sliceColor(strategy) {
  return strategy === "其他" ? "hsl(205 10% 62%)" : styleColors(strategy).color;
}

function bandLabel(band) {
  return `${count.format(band.min)}–${count.format(band.max)} 杯`;
}

function otherNote(slice) {
  if (slice.strategy !== "其他") return undefined;
  const parts = [];
  if (slice.unrecognized) parts.push(`未归入任何流派 ${count.format(slice.unrecognized)} 场`);
  if (slice.merged?.length) parts.push(`小流派：${slice.merged.join("、")}`);
  return parts.join("；") || undefined;
}

function useSlices(band) {
  return useMemo(() => band.slices.map(slice => ({ ...slice, color: sliceColor(slice.strategy) })), [band]);
}

function BandMeta({ band }) {
  return <small>{count.format(band.playerCount)} 人 · 战报 {count.format(band.reportedCount)} 人 · {count.format(band.scoredTotal)} 场
    {band.reportedCount < thinSample && <span className="band-thin"> · 样本少</span>}</small>;
}

function BandCard({ band, onOpen }) {
  const [active, setActive] = useState(null);
  const slices = useSlices(band);
  const label = bandLabel(band);
  return <article className="band-card" aria-label={`${label}流派分布`}>
    <header>
      <h4><button type="button" className="band-open" onClick={() => onOpen(band.min)} title="单独查看这一段">{label}</button></h4>
      <BandMeta band={band} />
    </header>
    {slices.length ? <div className="band-body">
      <div className="band-pie"><StrategyPie rows={slices} active={active} onActive={setActive} size={132}
        label={`${label}流派占比饼图，详细比例见旁边的列表`} /></div>
      <ol className="band-legend">{slices.map((slice, index) =>
        <li key={slice.strategy} className={active === index ? "active-row" : undefined}
          onPointerEnter={() => setActive(index)} onPointerLeave={() => setActive(null)}
          title={otherNote(slice) ?? slice.variants?.map(v => `${v.strategy} ${count.format(v.scoredCount)} 场`).join("、")}>
          <span className="color-key" style={{ background: slice.color }} />
          <span className="band-name">{slice.strategy}</span>
          <strong>{percent.format(slice.share)}</strong>
          <small>{count.format(slice.scoredCount)} 场</small>
        </li>)}</ol>
    </div> : <p className="band-empty">暂无有星数的进攻</p>}
  </article>;
}

function rate(part) {
  return part.scoredCount ? percent.format(part.threeStarCount / part.scoredCount) : "—";
}

// 气球冰狗 and 火球拆阵 slices hold their sub-styles; each family gets its own table under the pie.
// The census skips the 火球拆阵 table and instead lists what 其他 holds: small strategies and unrecognised attacks.
function VariantBreakdown({ slices, census }) {
  const families = slices.filter(slice => slice.variants?.length && !(census && slice.strategy === "火球拆阵"));
  const other = census && slices.find(slice => slice.strategy === "其他" && slice.parts?.length);
  if (!families.length && !other) return null;
  return <div className="band-variants">{families.map(slice =>
    <section key={slice.strategy} aria-label={`${slice.strategy}细分`}>
      <h5><span className="color-key" style={{ background: slice.color }} />{slice.strategy}细分
        <small>{count.format(slice.scoredCount)} 场</small></h5>
      <table className="band-table">
        <thead><tr><th scope="col">细分</th><th scope="col">占该流派</th><th scope="col">场数</th><th scope="col">三星率</th><th scope="col">使用人数</th></tr></thead>
        <tbody>{slice.variants.map(variant => <tr key={variant.strategy}>
          <th scope="row">{variant.strategy}</th>
          <td><strong>{percent.format(variant.share)}</strong></td>
          <td>{count.format(variant.scoredCount)}</td>
          <td>{rate(variant)}</td>
          <td>{variant.playerCount ? count.format(variant.playerCount) : "—"}</td>
        </tr>)}</tbody>
      </table>
    </section>)}
    {other && <section aria-label="其他细分">
      <h5><span className="color-key" style={{ background: other.color }} />其他细分（小众流派 / 未归入任何流派）
        <small>{count.format(other.scoredCount)} 场</small></h5>
      <table className="band-table">
        <thead><tr><th scope="col">流派</th><th scope="col">使用率</th><th scope="col">场数</th><th scope="col">三星率</th><th scope="col">使用人数</th></tr></thead>
        <tbody>{other.parts.map(part => <tr key={part.strategy}>
          <th scope="row">{part.strategy}</th>
          <td><strong>{percent.format(part.share)}</strong></td>
          <td>{count.format(part.scoredCount)}</td>
          <td>{rate(part)}</td>
          <td>{part.playerCount ? count.format(part.playerCount) : "—"}</td>
        </tr>)}</tbody>
      </table>
    </section>}</div>;
}

function BandDetail({ band, census }) {
  const [active, setActive] = useState(null);
  const slices = useSlices(band);
  const label = bandLabel(band);
  return <article className="band-card band-detail" aria-label={`${label}流派分布`}>
    <header><h4>{label}</h4><BandMeta band={band} /></header>
    {slices.length ? <div className="band-detail-body">
      <div className="band-pie"><StrategyPie rows={slices} active={active} onActive={setActive} size={340}
        label={`${label}流派占比饼图，详细比例见旁边的表格`} /></div>
      <table className="band-table">
        <thead><tr><th scope="col">流派</th><th scope="col">占比</th><th scope="col">场数</th><th scope="col">三星率</th><th scope="col">使用人数</th></tr></thead>
        <tbody>{slices.map((slice, index) => {
          const note = otherNote(slice);
          return <tr key={slice.strategy} className={active === index ? "active-row" : undefined}
            onPointerEnter={() => setActive(index)} onPointerLeave={() => setActive(null)}>
            <th scope="row"><span className="color-key" style={{ background: slice.color }} />{slice.strategy}
              {note && <small className="band-note">{note}</small>}</th>
            <td><strong>{percent.format(slice.share)}</strong></td>
            <td>{count.format(slice.scoredCount)}</td>
            <td>{slice.scoredCount ? percent.format(slice.threeStarCount / slice.scoredCount) : "—"}</td>
            <td>{slice.playerCount ? count.format(slice.playerCount) : "—"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="band-empty">暂无有星数的进攻</p>}
    <VariantBreakdown slices={slices} census={census} />
  </article>;
}

export function BandWidthControl({ width, onWidth }) {
  return <div className="metric-control" role="group" aria-label="杯数段宽度">
    {widths.map(value => <button key={value} type="button" aria-pressed={width === value}
      onClick={() => onWidth(value)}>{value} 杯</button>)}
  </div>;
}

// One trophy band at a time with a band picker, or every band at once with 「显示全部」.
// players: [trophies] or [trophies, compactStrategies(...)].
// census: the 传奇 I 普查 page, which lists 其他 under the pie in place of the 火球拆阵 split.
export function TrophyBandPanel({ players, label, description, tools, census = false }) {
  const [width, setWidth] = useState(100);
  const [chosen, setChosen] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const overview = useMemo(() => players ? compactBands(players, width) : [], [players, width]);
  const detailed = useMemo(() => players ? compactBands(players, width, 12) : [], [players, width]);
  const busiest = detailed.reduce((best, band) => !best || band.playerCount > best.playerCount ? band : best, null);
  const band = (chosen !== null && detailed.find(item => item.min === Math.floor(chosen / width) * width)) || busiest;

  function open(min) {
    setChosen(min);
    setShowAll(false);
  }

  return <section className="overview-bands" aria-label={label}>
    <header>
      <div>
        <h3>杯数段流派分布</h3>
        <p>{description}</p>
      </div>
      <div className="band-tools">
        {!showAll && band && <label className="band-pick">杯数段
          <select value={band.min} onChange={event => setChosen(Number(event.target.value))}>
            {detailed.map(item => <option key={item.min} value={item.min}>
              {bandLabel(item)}（{count.format(item.playerCount)} 人）</option>)}
          </select></label>}
        <BandWidthControl width={width} onWidth={setWidth} />
        <button type="button" aria-pressed={showAll} disabled={!detailed.length}
          onClick={() => setShowAll(value => !value)}>{showAll ? "单段查看" : "显示全部"}</button>
        {tools}
      </div>
    </header>
    {showAll
      ? overview.length > 0 && <div className="band-grid">{overview.map(item => <BandCard key={item.min} band={item} onOpen={open} />)}</div>
      : band && <BandDetail key={band.min} band={band} census={census} />}
  </section>;
}

export default function TrophyBandStrategies({ rows, metricsByTag, pending, settled, day, scope, limit }) {
  const [snapshot, setSnapshot] = useState(() => readSnapshot(scope));
  const current = snapshot?.day === day;

  function capture() {
    const next = takeSnapshot(rows, metricsByTag, day);
    setSnapshot(next);
    try { localStorage.setItem(storageKey(scope), JSON.stringify(next)); } catch { /* storage full: keep for this session */ }
  }

  // Fixed once per legend day (13:00 Beijing): the first snapshot is taken after the day's reports finish
  // collecting. Later report updates leave it alone until the user asks for a new one.
  useEffect(() => {
    if (!current && !pending && rows.length && metricsByTag.size && settled >= rows.length) capture();
  }, [current, pending, settled, rows, metricsByTag]); // eslint-disable-line react-hooks/exhaustive-deps

  return <TrophyBandPanel players={snapshot?.players} label="杯数段流派分布" description={<>
    {snapshot ? <>
      {current ? "本联赛日" : "上一联赛日"}统计 · <time dateTime={snapshot.takenAt}>{formatTime(snapshot.takenAt)}（北京时间）</time>
      {" "}· 榜单 {count.format(snapshot.playerCount)} 人，战报 {count.format(snapshot.reportedCount)} 人
      {!current && " · 今日战报收集完成后自动换新"}
    </> : pending ? "战报收集完成后生成本联赛日的统计…" : "暂无统计"}
    {" "}· 只计有星数的进攻，「其他」为未归入任何流派的进攻{snapshot && snapshot.playerCount < limit && `，官方本次只返回 ${count.format(snapshot.playerCount)} 人`}
  </>} tools={<button type="button" disabled={!rows.length || !metricsByTag.size} onClick={capture}
    title={pending ? "战报仍在收集，更新将只包含已取得的部分" : undefined}>更新统计</button>} />;
}
