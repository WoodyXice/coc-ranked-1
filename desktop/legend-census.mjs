import { compactStrategies, legendDayNumber, strategiesWithOther } from "../insights.mjs";

// Legend I census: merge every country's Legend I board, then follow recent opponents.
// Players in thinly covered 100-trophy bands are expanded first, so the census reaches
// the middle and lower bands that the country boards barely show.

export const defaultCensusTarget = 10_000;
const bandWidth = 100;
const workerCount = 4;
const saveInterval = 5_000;
const publishInterval = 500;
const failureLimit = 25;

const band = trophies => Math.floor(trophies / bandWidth);

export function newCensus(day, startedAt, target = defaultCensusTarget) {
  return {
    version: 1, day, target, startedAt: new Date(startedAt).toISOString(), updatedAt: null, finishedAt: null,
    status: "running", stopReason: null, error: null,
    regions: { total: null, pending: [], done: 0, failed: 0 },
    // tag -> { playerName, trophies, source: "region" | "opponent", state: "queued" | "done" | "failed", strategies?, attackCount? }
    players: {},
    // tag -> band of the player whose log mentioned it; trophies are unknown until the profile is read.
    unknown: {},
    rejected: [],
  };
}

export function validCensus(value) {
  return value?.version === 1 && Number.isInteger(value.day) && value.players && typeof value.players === "object"
    && value.unknown && typeof value.unknown === "object" && Array.isArray(value.rejected) && Array.isArray(value.regions?.pending)
    ? value : null;
}

export function censusSummary(state) {
  if (!state) return null;
  let surveyed = 0, failed = 0, queued = 0, fromRegions = 0, fromOpponents = 0;
  for (const player of Object.values(state.players)) {
    if (player.state === "done") surveyed++;
    else if (player.state === "failed") failed++;
    else queued++;
    if (player.source === "region") fromRegions++;
    else fromOpponents++;
  }
  const { day, target, status, stopReason, error, startedAt, updatedAt, finishedAt } = state;
  const { total, done, failed: regionFailures } = state.regions;
  return {
    day, target, status, stopReason, error, startedAt, updatedAt, finishedAt,
    regions: { total, done, failed: regionFailures },
    known: surveyed + failed + queued, surveyed, failed, queued, fromRegions, fromOpponents,
    unknown: Object.keys(state.unknown).length,
  };
}

// Compact rows for the trophy-band charts: [trophies] or [trophies, [[strategy, scoredCount, threeStarCount, variants?], ...]],
// variants being [[subStrategy, scoredCount, threeStarCount], ...] for 气球冰狗 and 火球拆阵. Older census files list the
// sub-styles by name; merging puts them under their parent.
export function censusResult(state) {
  if (!state) return null;
  const players = Object.values(state.players).map(player => player.state === "done"
    ? [player.trophies, compactStrategies(player.strategies)]
    : [player.trophies]);
  return { ...censusSummary(state), players };
}

function fatal(error) {
  return error?.status === 401 || error?.status === 403 || error?.status === 429;
}

function hasSurveys(state) {
  return !!state && Object.values(state.players).some(player => player.state === "done");
}

// archive keeps the census a new one replaces ({ load, save, clear }). Its charts stay on show, and its file stays,
// until the new census completes; a stopped or interrupted new census leaves it in place.
export function createLegendCensus({ makeSource, load, save, publish, archive: storage, now = Date.now, workers = workerCount } = {}) {
  let state = null;
  try { state = validCensus(load?.()); } catch { state = null; }
  if (state?.status === "running") Object.assign(state, { status: "stopped", stopReason: "interrupted" });
  let archive = null;
  try { archive = validCensus(storage?.load?.()); } catch { archive = null; }
  if (archive && state?.status === "done") clearArchive();

  function clearArchive() {
    archive = null;
    try { storage?.clear?.(); } catch { /* a leftover file is replaced or cleared by the next run */ }
  }

  function keepAsArchive(previous) {
    // A complete census replaces an older archive; an unfinished one is kept only when nothing older is.
    if (!hasSurveys(previous) || (archive && previous.status !== "done")) return;
    archive = previous;
    try { storage?.save?.(previous); } catch { /* still shown from memory for this session */ }
  }

  function summary() {
    const current = censusSummary(state);
    if (!current || !archive) return current;
    const { day, startedAt, finishedAt, surveyed } = censusSummary(archive);
    return { ...current, previous: { day, startedAt, finishedAt, surveyed } };
  }
  let run = null;
  let lastSave = 0;
  let lastPublish = 0;
  let publishTimer = null;

  function persist(force = false) {
    if (!state || !save) return;
    const time = now();
    if (!force && time - lastSave < saveInterval) return;
    lastSave = time;
    state.updatedAt = new Date(time).toISOString();
    try { save(state); } catch { /* the in-memory census keeps going; the next save retries */ }
  }

  function announce(force = false) {
    if (!publish) return;
    const time = now();
    if (force || time - lastPublish >= publishInterval) {
      clearTimeout(publishTimer);
      publishTimer = null;
      lastPublish = time;
      publish(summary());
    } else if (!publishTimer) {
      publishTimer = setTimeout(() => announce(true), publishInterval);
    }
  }

  async function execute(current, token) {
    const sources = Array.from({ length: workers }, () => makeSource(token));
    const counts = new Map();
    const queues = new Map();
    const unknownByBand = new Map();
    const rejected = new Set(state.rejected);
    let known = 0;
    let surveyed = 0;
    let consecutiveFailures = 0;
    const push = (map, key, tag) => { if (!map.has(key)) map.set(key, []); map.get(key).push(tag); };

    function addKnown(playerTag, playerName, trophies, source) {
      if (state.players[playerTag] || !Number.isFinite(trophies)) return;
      state.players[playerTag] = { playerName, trophies, source, state: "queued" };
      delete state.unknown[playerTag];
      known++;
      counts.set(band(trophies), (counts.get(band(trophies)) ?? 0) + 1);
      push(queues, band(trophies), playerTag);
    }

    for (const [tag, player] of Object.entries(state.players)) {
      known++;
      counts.set(band(player.trophies), (counts.get(band(player.trophies)) ?? 0) + 1);
      if (player.state === "done") surveyed++;
      // Failed surveys get one more try when a stopped census continues.
      else { player.state = "queued"; push(queues, band(player.trophies), tag); }
    }
    for (const [tag, hint] of Object.entries(state.unknown)) push(unknownByBand, hint, tag);

    function stopping() {
      if (current.stopping) return true;
      if (legendDayNumber(now()) !== state.day) { current.stopping = true; state.stopReason = "day"; return true; }
      return false;
    }

    function failed(error) {
      if (fatal(error)) { current.stopping = true; state.error = error.message; return; }
      if (++consecutiveFailures >= failureLimit) {
        current.stopping = true;
        state.error = "连续多次请求失败，已暂停。请检查网络后继续收集。";
      }
    }

    // Phase 1: every country's Legend I board.
    if (state.regions.total === null) {
      const countries = await sources[0].countries();
      state.regions.total = countries.length;
      state.regions.pending = countries.map(({ id }) => id);
      announce(true);
    }
    await Promise.all(sources.map(async source => {
      while (!stopping() && state.regions.pending.length) {
        const id = state.regions.pending.shift();
        try {
          for (const row of await source.legendRanking(id)) addKnown(row.playerTag, row.playerName, row.trophies, "region");
          state.regions.done++;
          consecutiveFailures = 0;
        } catch (error) {
          state.regions.failed++;
          failed(error);
        }
        announce();
        persist();
      }
    }));

    // Phase 2: survey recent battles, thinnest trophy band first, and profile newly met opponents.
    function nextTask() {
      const discovering = known < state.target;
      let best = null;
      for (const key of new Set([...queues.keys(), ...(discovering ? unknownByBand.keys() : [])])) {
        if (!queues.get(key)?.length && !(discovering && unknownByBand.get(key)?.length)) continue;
        const count = counts.get(key) ?? 0;
        if (best === null || count < best.count || (count === best.count && key > best.key)) best = { key, count };
      }
      if (!best) return null;
      if (discovering && unknownByBand.get(best.key)?.length) {
        const tag = unknownByBand.get(best.key).shift();
        return state.unknown[tag] === undefined ? nextTask() : { kind: "profile", tag };
      }
      return { kind: "survey", tag: queues.get(best.key).shift() };
    }

    let inFlight = 0;
    const waiting = new Set();
    const changed = () => { for (const resolve of waiting) resolve(); waiting.clear(); };
    await Promise.all(sources.map(async source => {
      while (!stopping() && surveyed < state.target) {
        const task = nextTask();
        if (!task) {
          if (!inFlight) break;
          await new Promise(resolve => { waiting.add(resolve); });
          continue;
        }
        inFlight++;
        try {
          if (task.kind === "profile") {
            const profile = await source.player(task.tag);
            delete state.unknown[task.tag];
            if (profile.legend && Number.isFinite(profile.trophies)) addKnown(profile.playerTag, profile.playerName, profile.trophies, "opponent");
            else { rejected.add(task.tag); state.rejected.push(task.tag); }
          } else {
            const player = state.players[task.tag];
            const { metrics, opponents } = await source.survey(task.tag);
            Object.assign(player, { state: "done", strategies: strategiesWithOther(metrics), attackCount: metrics.attackCount });
            surveyed++;
            const hint = band(player.trophies);
            // Once enough players are known, new names would only be stored, never profiled.
            for (const tag of known < state.target ? opponents : []) {
              if (state.players[tag] || rejected.has(tag) || state.unknown[tag] !== undefined) continue;
              state.unknown[tag] = hint;
              push(unknownByBand, hint, tag);
            }
          }
          consecutiveFailures = 0;
        } catch (error) {
          if (task.kind === "survey") state.players[task.tag].state = "failed";
          else { delete state.unknown[task.tag]; rejected.add(task.tag); state.rejected.push(task.tag); }
          failed(error);
        } finally {
          inFlight--;
          changed();
        }
        announce();
        persist();
      }
      changed();
    }));
  }

  function start(token, { target = defaultCensusTarget, fresh = false } = {}) {
    if (run) return summary();
    const time = now();
    const day = legendDayNumber(time);
    const goal = Number.isSafeInteger(target) && target > 0 ? Math.min(target, 50_000) : defaultCensusTarget;
    if (fresh || !state || state.day !== day) {
      keepAsArchive(state);
      state = newCensus(day, time, goal);
    } else state.target = goal;
    Object.assign(state, { status: "running", stopReason: null, error: null, finishedAt: null });
    const current = { stopping: false };
    run = current;
    current.done = execute(current, token).catch(error => {
      state.error = error?.message || "收集失败。";
    }).finally(() => {
      const complete = !current.stopping && !state.error;
      Object.assign(state, { status: complete ? "done" : "stopped", finishedAt: new Date(now()).toISOString() });
      if (!complete && !state.stopReason) state.stopReason = state.error ? "error" : "user";
      run = null;
      if (complete) clearArchive();
      persist(true);
      announce(true);
    });
    announce(true);
    return summary();
  }

  function stop() {
    if (run) run.stopping = true;
    return summary();
  }

  return {
    start,
    stop,
    summary,
    // Until a new census completes, the charts keep showing the one it replaces.
    result: () => archive ? { ...censusResult(archive), previous: true } : censusResult(state),
    running: () => !!run,
    whenIdle: () => run?.done ?? Promise.resolve(),
    flush: () => persist(true),
  };
}
