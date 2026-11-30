import { useEffect, useReducer, useState } from "react";
import { legendDayNumber, nextLegendDayStart } from "../insights.mjs";

const empty = { status: "loading", data: null, days: [], error: "" };

export function useLegendSettlements(location, limit, day, active, rememberScope) {
  const [saved, setSaved] = useState(null);
  const [refreshId, refresh] = useReducer(n => n + 1, 0);
  const key = JSON.stringify([location, limit, day]);
  useEffect(() => {
    if (!active || location == null || !window.cocApp?.readLegendSettlements) return;
    let cancelled = false, timer, revision, register = rememberScope;
    async function read() {
      let delay = 60000;
      try {
        const next = await window.cocApp.readLegendSettlements({ location, limit, day, revision, register });
        if (cancelled) return;
        register = false;
        revision = next.revision;
        if (!next.unchanged) {
          setSaved({ key, status: "ready", data: next.board ?? null, days: next.days ?? [], error: "" });
        } else {
          setSaved(prior => prior?.status === "error" ? { ...prior, status: "ready", error: "" } : prior);
        }
        if (day !== null) delay = 15000;
      } catch (error) {
        if (cancelled) return;
        setSaved(prior => ({ ...(prior?.key === key ? prior : empty), key,
          status: "error", error: error.message || "读取换日快照失败。" }));
      }
      const now = Date.now();
      timer = setTimeout(read, Math.min(delay, nextLegendDayStart(now) - now));
    }
    void read();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [key, location, limit, day, active, rememberScope, refreshId]);
  return [saved?.key === key ? saved : empty, refresh];
}

function leagueDate(day) {
  return new Date(day * 86400000).toISOString().slice(0, 10);
}

export function SettlementSource({ days, day, onChange }) {
  const today = legendDayNumber(Date.now());
  const past = new Set(days.map(entry => entry.day).filter(value => value !== today));
  if (typeof day === "number") past.add(day);
  return <label className="settlement-source">榜单口径{" "}
    <select value={day ?? "live"} onChange={event => {
      const next = event.target.value;
      onChange(next === "live" ? null : next === "today" ? next : Number(next));
    }}>
      <option value="live">实时榜单</option>
      <option value="today">{leagueDate(today)} 13:30 快照</option>
      {[...past].sort((a, b) => b - a).map(value => <option key={value} value={value}>{leagueDate(value)} 13:30 快照</option>)}
    </select>
  </label>;
}
