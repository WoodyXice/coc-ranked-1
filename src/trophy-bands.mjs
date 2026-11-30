export function trophyBandStart(trophies) {
  return Number.isSafeInteger(trophies) && trophies >= 0 ? Math.floor(trophies / 100) * 100 : null;
}

export function trophyBandSummary(rows, metricsByTag) {
  const bands = new Map();
  let minimum = null, maximum = null, missingCount = 0;
  for (const row of rows) {
    const lower = trophyBandStart(row.trophies);
    if (lower === null) {
      missingCount++;
      continue;
    }
    minimum = Math.min(minimum ?? row.trophies, row.trophies);
    maximum = Math.max(maximum ?? row.trophies, row.trophies);
    let band = bands.get(lower);
    if (!band) {
      band = { playerCount: 0, reportCount: 0, recognizedCount: 0, strategyCounts: new Map() };
      bands.set(lower, band);
    }
    band.playerCount++;
    const metrics = metricsByTag.get(row.playerTag);
    if (!metrics) continue;
    band.reportCount++;
    if (!metrics.strategy || metrics.strategy === "其他") continue;
    band.recognizedCount++;
    const counts = band.strategyCounts;
    counts.set(metrics.strategy, (counts.get(metrics.strategy) ?? 0) + 1);
  }
  return { bands, minimum, maximum, missingCount, total: rows.length };
}
