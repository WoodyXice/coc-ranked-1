import { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import { fetchLegendLeaderboard, legendBoardLimit, legendBoardLocation } from "../collector.mjs";
import { legendDayNumber, nextLegendDayStart } from "../insights.mjs";
import { createLegendMetricsCollector } from "./service.mjs";

const minute = 60_000;
const dayMs = 24 * 60 * minute;
const sampleDelay = 30 * minute;
const captureWindow = 5 * minute;
const batchSize = 4;
const pack = value => gzipSync(JSON.stringify(value), { level: 1 });
const unpack = bytes => JSON.parse(gunzipSync(bytes).toString("utf8"));

function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    action();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// The roster and trophies are written exactly once per date and location.
// Later battle-log reads only fill metrics for members of that frozen roster.
export function createLegendSettlements({ file, generation, getToken, readHistory, now = Date.now,
  fetchBoard = fetchLegendLeaderboard, makeCollector = createLegendMetricsCollector }) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS boards (
      day INTEGER NOT NULL, location TEXT NOT NULL, captured_at TEXT NOT NULL, sample_at TEXT NOT NULL,
      data BLOB NOT NULL, PRIMARY KEY(day,location)
    );
    CREATE TABLE IF NOT EXISTS members (
      day INTEGER NOT NULL, location TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY(day,location,tag)
    );
    CREATE TABLE IF NOT EXISTS metrics (
      day INTEGER NOT NULL, tag TEXT NOT NULL, data BLOB, checked_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day,tag)
    );
    CREATE INDEX IF NOT EXISTS pending_metrics ON metrics(day,retry_at) WHERE data IS NULL;
  `);
  const getSetting = db.prepare("SELECT value FROM settings WHERE key=?");
  const setSetting = db.prepare("INSERT OR REPLACE INTO settings VALUES (?,?)");
  const getBoard = db.prepare("SELECT * FROM boards WHERE day=? AND location=?");
  const hasBoard = db.prepare("SELECT 1 FROM boards WHERE day=? AND location=?");
  const addBoard = db.prepare("INSERT INTO boards VALUES (?,?,?,?,?)");
  const addMember = db.prepare("INSERT OR IGNORE INTO members VALUES (?,?,?)");
  const addMetric = db.prepare("INSERT OR IGNORE INTO metrics(day,tag) VALUES (?,?)");
  const nextBatch = db.prepare("SELECT tag,attempts FROM metrics WHERE day=? AND data IS NULL AND retry_at<=? ORDER BY attempts,rowid LIMIT ?");
  const firstRetry = db.prepare("SELECT retry_at FROM metrics WHERE day=? AND data IS NULL ORDER BY retry_at LIMIT 1");
  const finishMetric = db.prepare("UPDATE metrics SET data=?, checked_at=? WHERE day=? AND tag=? AND data IS NULL");
  const retryMetric = db.prepare("UPDATE metrics SET attempts=attempts+1, retry_at=? WHERE day=? AND tag=? AND data IS NULL");
  const joined = "FROM members m JOIN metrics s ON s.day=m.day AND s.tag=m.tag WHERE m.day=? AND m.location=?";
  const progress = db.prepare("SELECT COUNT(*) AS total, COUNT(s.checked_at) AS ready " + joined);
  const entries = db.prepare("SELECT m.tag,s.checked_at,s.data " + joined + " AND s.data IS NOT NULL");
  const dates = db.prepare("SELECT day, captured_at AS capturedAt FROM boards WHERE location=? AND day BETWEEN ? AND ? ORDER BY day DESC");
  let session = 0, closed = false, running = false, timer, scheduleId = 0;
  let inFlight, inFlightDay, collector, collectorDay, lastPruned;
  const retries = new Map();

  function reset(nextGeneration) {
    session++;
    collector = undefined;
    inFlight = undefined;
    lastPruned = undefined;
    retries.clear();
    transaction(db, () => {
      db.exec("DELETE FROM metrics; DELETE FROM members; DELETE FROM boards; DELETE FROM settings;");
      setSetting.run("generation", nextGeneration);
    });
    generation = nextGeneration;
  }
  if (getSetting.get("generation")?.value !== generation) reset(generation);

  function remember(location, limit) {
    const scope = legendBoardLocation(location);
    const size = legendBoardLimit(limit);
    const key = scope === "global" ? "global" : "region";
    const value = JSON.stringify({ location: scope, limit: size });
    if (getSetting.get(key)?.value !== value) setSetting.run(key, value);
  }

  function prune(day) {
    if (lastPruned === day) return;
    transaction(db, () => {
      for (const table of ["metrics", "members", "boards"]) db.prepare("DELETE FROM " + table + " WHERE day<?").run(day - 6);
    });
    lastPruned = day;
  }

  function read({ location = "global", limit = 200, day: selected = null, revision, register = false } = {}) {
    const scope = String(legendBoardLocation(location));
    if (register) remember(location, limit);
    const today = legendDayNumber(now());
    prune(today);
    const days = dates.all(scope, today - 6, today);
    const day = selected === "today" ? today : selected;
    if (day !== null && !Number.isSafeInteger(day)) throw new Error("请选择有效的结算日期。");
    const meta = day !== null && day >= today - 6 && day <= today && hasBoard.get(day, scope);
    if (!meta) return { days, day, board: null, revision: null };
    const { ready, total } = progress.get(day, scope);
    const collecting = day === today && ready < total;
    const version = [generation, day, scope, ready, collecting, days.map(row => row.day).join(",")].join(":");
    if (version === revision) return { days, day, revision: version, unchanged: true };
    const row = getBoard.get(day, scope);
    return { days, day, revision: version, board: {
      ...unpack(row.data), resetAt: row.sample_at, fetchedAt: row.captured_at, collecting,
      cachedMetrics: entries.all(day, scope).map(entry => ({
        playerTag: entry.tag, checkedAt: entry.checked_at, metrics: unpack(entry.data),
      })),
    } };
  }

  async function capture(scope, token, day, start, version) {
    const key = String(scope.location);
    const time = now();
    if (time < start || time >= start + captureWindow || hasBoard.get(day, key) || (retries.get(key) ?? 0) > time) return;
    retries.set(key, now() + 15_000);
    try {
      const board = await fetchBoard({ ...scope, token });
      const at = now();
      if (closed || session !== version || at < start || at >= start + captureWindow || board.paginationInterrupted) return;
      const capturedAt = new Date(at).toISOString();
      transaction(db, () => {
        if (hasBoard.get(day, key)) return;
        addBoard.run(day, key, capturedAt, new Date(start).toISOString(), pack(board));
        for (const { playerTag } of board.rows) {
          addMember.run(day, key, playerTag);
          addMetric.run(day, playerTag);
        }
      });
    } catch {
      // Retry the ranking only while its observation window is still open.
    }
  }

  async function work(version) {
    const epoch = now();
    const day = legendDayNumber(epoch);
    const resetAt = nextLegendDayStart(epoch) - dayMs;
    const start = resetAt + sampleDelay;
    prune(day);
    const sampling = epoch >= start && epoch < start + captureWindow;
    const scopes = sampling ? [JSON.parse(getSetting.get("global")?.value ?? '{"location":"global","limit":200}'),
      JSON.parse(getSetting.get("region")?.value ?? "null")].filter(scope => scope && !hasBoard.get(day,String(scope.location))) : [];
    if (!scopes.length && !nextBatch.get(day, epoch, 1)) return false;
    const token = await getToken();
    if (!token || closed || version !== session) return false;
    await Promise.all(scopes.map(scope => capture(scope, token, day, start, version)));
    if (closed || session !== version || legendDayNumber(now()) !== day) return false;
    const batch = nextBatch.all(day, now(), batchSize);
    if (!batch.length) return false;
    const asOf = resetAt - 1;
    if (!collector || collectorDay !== day) {
      collector = makeCollector(token, new Date(asOf));
      collectorDay = day;
    }
    const collect = collector;
    await Promise.all(batch.map(async ({ tag, attempts }) => {
      let metrics;
      try { metrics = await collect(tag, readHistory?.(tag, asOf)); } catch {}
      if (closed || session !== version || legendDayNumber(now()) !== day) return;
      if (metrics) finishMetric.run(pack(metrics), now(), day, tag);
      else retryMetric.run(now() + Math.min(30 * minute, 15_000 * 2 ** Math.min(attempts, 8)), day, tag);
    }));
    return true;
  }

  function tick() {
    if (closed) return Promise.resolve(false);
    const day = legendDayNumber(now());
    if (inFlight && day !== inFlightDay) {
      // A suspended process can resume with yesterday's HTTP requests still pending.
      session++;
      inFlight = undefined;
      retries.clear();
    }
    if (inFlight) return inFlight;
    inFlightDay = day;
    const version = session;
    inFlight = work(version).finally(() => { if (version === session) inFlight = undefined; });
    return inFlight;
  }
  function schedule(delay) {
    clearTimeout(timer);
    const id = ++scheduleId;
    timer = setTimeout(async () => {
      let progress = false;
      try { progress = await tick(); } catch {}
      if (closed || id !== scheduleId) return;
      const time = now();
      const target = nextLegendDayStart(time) - dayMs + sampleDelay;
      let next = minute;
      if (time < target) next = Math.min(next, target - time);
      if (time >= target && time < target + captureWindow) next = 15_000;
      const retryAt = firstRetry.get(legendDayNumber(time))?.retry_at;
      if (retryAt > time) next = Math.min(next, retryAt - time);
      else if (retryAt !== undefined && progress) next = Math.min(next, 250);
      schedule(next);
    }, delay);
    timer.unref();
  }
  function wake() {
    if (running && !closed) schedule(0);
  }
  function start() {
    if (running || closed) return;
    running = true;
    wake();
  }
  function close() {
    if (closed) return;
    closed = true;
    session++;
    clearTimeout(timer);
    db.close();
  }
  return { start, wake, tick, read, remember, reset, close };
}
