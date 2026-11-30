// Rank ranges include both ends. Cup ranges end at the start of the next band.
export function parseLeaderboardRange(kind, text) {
  const value = String(text).normalize("NFKC").trim();
  const match = value.match(/^(\d+)(?:\s*(?:[-‐‑‒–—―−~至到])\s*(\d+))?$/u);
  if (!match) throw new Error(kind === "cups" ? "输入杯数或范围，例如 5400–5500" : "输入名次或范围，例如 200、100–200");
  const first = Number(match[1]);
  const last = match[2] === undefined ? first : Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) throw new Error("数值过大");
  if (kind === "rank") {
    if (first < 1 || last < first) throw new Error("名次从 1 开始，结束名次须大于或等于起始名次");
    return { kind, min: match[2] === undefined ? 1 : first, max: last };
  }
  if (kind !== "cups") throw new Error("请选择名次或杯数");
  if (match[2] !== undefined) {
    if (last <= first) throw new Error("杯段上限须大于下限");
    return { kind, min: first, max: last };
  }
  const min = Math.floor(first / 100) * 100;
  if (!Number.isSafeInteger(min + 100)) throw new Error("数值过大");
  return { kind, min, max: min + 100 };
}

function rangeValue(row, kind) {
  const value = kind === "rank" ? row.rank : row.trophies;
  return Number.isSafeInteger(value) && value >= (kind === "rank" ? 1 : 0) ? value : null;
}

export function filterLeaderboardRows(rows, range) {
  if (!range) return rows;
  const end = range.kind === "cups" ? range.max - 1 : range.max;
  return rows.filter(row => {
    const value = rangeValue(row, range.kind);
    return value !== null && value >= range.min && value <= end;
  });
}

export function leaderboardRangeCoverage(rows, range) {
  let lowest = Infinity, highest = -Infinity, missing = 0;
  for (const row of rows) {
    const value = rangeValue(row, range.kind);
    if (value === null) missing++;
    else {
      lowest = Math.min(lowest, value);
      highest = Math.max(highest, value);
    }
  }
  const end = range.kind === "cups" ? range.max - 1 : range.max;
  const from = Math.max(range.min, lowest), to = Math.min(end, highest);
  const minimum = Number.isFinite(lowest) ? lowest : null;
  if (from > to) return { status: "uncovered", minimum, missing };
  return { status: from > range.min || to < end ? "partial" : "within", from, to, minimum, missing };
}

export function commonStrategiesByPlayer(rows, metricsByTag) {
  const counts = new Map();
  let noReport = 0, unrecognized = 0;
  for (const { playerTag } of rows) {
    const metrics = metricsByTag.get(playerTag);
    if (!metrics) noReport++;
    else if (!metrics.strategy || metrics.strategy === "其他") unrecognized++;
    else counts.set(metrics.strategy, (counts.get(metrics.strategy) ?? 0) + 1);
  }
  const countsByUse = [...counts].sort(([left, a], [right, b]) =>
    b - a || left.localeCompare(right, "zh-CN"));
  return { countsByUse, noReport, unrecognized };
}
