import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BAR_SECONDS = 300;
const FRESH_SECONDS = 45;
const CLOSE_GRACE_SECONDS = 15 * 60;
const TURN_STEP = 3;
const TURN_RETURN = 0.0005;
const VENUES = ['coinbase', 'kraken'];
const HORIZONS = {
  '1h': { seconds: 3600, history: 14400, displayBar: 300 },
  '2h': { seconds: 7200, history: 21600, displayBar: 300 },
  '4h': { seconds: 14400, history: 36000, displayBar: 900 },
  '8h': { seconds: 28800, history: 57600, displayBar: 1800 },
};

const validPrice = value => Number.isFinite(value) && value > 0;
const validTime = value => Number.isSafeInteger(value) && value > 0;
const barTime = value => validTime(value) && value % BAR_SECONDS === 0;
const bucket = time => time - time % BAR_SECONDS;

function freshMarket(market, now) {
  return market?.mode === 'live' && VENUES.includes(market.source) && validPrice(market.price) &&
    validTime(market.quoteAt) && market.quoteAt <= now && now - market.quoteAt <= FRESH_SECONDS;
}

function pinTrack(market, forecast, horizon, policy) {
  const points = forecast?.points;
  const startTime = bucket(market.quoteAt);
  if (typeof forecast?.modelVersion !== 'string' || !forecast.modelVersion ||
      !Array.isArray(points) || points.length !== policy.seconds / BAR_SECONDS + 1 ||
      points[0]?.price !== market.price ||
      !points.every((point, index) => point?.time === startTime + index * BAR_SECONDS &&
        validPrice(point.price) && validPrice(point.low) && validPrice(point.high) &&
        point.low <= point.price && point.price <= point.high)) return null;

  const historyStart = startTime - policy.history - policy.displayBar * 2;
  const history = (market.candles ?? []).filter(bar => bar.time >= historyStart && bar.time < startTime);
  if (!history.length) return null;
  return {
    id: `${market.source}:${horizon}:${forecast.modelVersion}:${market.quoteAt}`,
    venue: market.source,
    version: forecast.modelVersion,
    quoteAt: market.quoteAt,
    startTime,
    endTime: startTime + policy.seconds,
    startPrice: market.price,
    history,
    forecast: structuredClone(forecast),
    actual: [],
    status: 'tracking',
    completed: false,
  };
}

function closedPrices(bars, now) {
  const prices = new Map();
  for (const bar of bars) {
    // Candle timestamps identify starts. A path point is compared at the candle end.
    if (barTime(bar?.time) && bar.time + BAR_SECONDS <= now && validPrice(bar.close)) {
      prices.set(bar.time + BAR_SECONDS, bar.close);
    }
  }
  return prices;
}

function updateTrack(track, prices, now) {
  const known = new Map(track.actual.map(point => [point.time, point]));
  const actual = track.forecast.points.slice(1).flatMap(({ time }) => {
    if (known.has(time)) return [known.get(time)];
    if (!prices.has(time)) return [];
    return [{ time, price: prices.get(time) }];
  });
  const completed = actual.length === track.forecast.points.length - 1;
  const status = completed ? 'completed' : now >= track.endTime + CLOSE_GRACE_SECONDS ? 'incomplete' : 'tracking';
  return actual.length === track.actual.length && status === track.status
    ? track : { ...track, actual, status, completed };
}

function winner(ghost, flat) {
  if (Math.abs(ghost - flat) < 0.005) return 'tie';
  return ghost < flat ? 'ghost' : 'flat';
}

function reversal(before, middle, after, minimumMove) {
  const left = middle - before;
  const right = after - middle;
  return Math.abs(left) >= minimumMove && Math.abs(right) >= minimumMove && Math.sign(left) !== Math.sign(right)
    ? Math.sign(left) : 0;
}

function indicatorError(actualPct, estimatePct, baselinePct) {
  if (!Number.isFinite(actualPct) || !Number.isFinite(estimatePct)) return null;
  return {
    actualPct,
    errorPct: Math.abs(actualPct - estimatePct),
    baselineErrorPct: Number.isFinite(baselinePct) ? Math.abs(actualPct - baselinePct) : null,
  };
}

function scoreNextHour(track, actual) {
  const { nextHour, points } = track.forecast;
  if (!nextHour || track.endTime - track.startTime !== HORIZONS['1h'].seconds ||
      nextHour.startTime !== track.startTime || nextHour.source !== track.venue) return null;

  const momentumPrice = actual.get(track.startTime + 15 * 60);
  const momentum = indicatorError((momentumPrice / track.startPrice - 1) * 100,
    nextHour.momentum?.returnPct, nextHour.momentum?.baselinePct);

  let previous = track.startPrice;
  let variance = 0;
  for (const { time } of points.slice(1)) {
    const price = actual.get(time);
    if (!validPrice(price)) return { momentum, volatility: null };
    variance += Math.log(price / previous) ** 2;
    previous = price;
  }
  const volatility = indicatorError(100 * Math.sqrt(variance), nextHour.volatility?.pct, nextHour.volatility?.baselinePct);
  return { momentum, volatility };
}

function scoreTrack(track) {
  const points = track.forecast.points;
  const actual = new Map(track.actual.map(point => [point.time, point.price]));
  let ghostError = 0;
  let flatError = 0;
  let endpoint = null;
  for (const point of points.slice(1)) {
    const price = actual.get(point.time);
    if (price === undefined) continue;
    const ghost = Math.abs(price - point.price);
    const flat = Math.abs(price - track.startPrice);
    ghostError += ghost;
    flatError += flat;
    if (point.time === track.endTime) endpoint = { ghostError: ghost, flatError: flat, winner: winner(ghost, flat) };
  }

  actual.set(track.startTime, track.startPrice);
  let turnWindows = 0;
  let turnsPredicted = 0;
  let turnsObserved = 0;
  let turnsMatched = 0;
  const minimumMove = track.startPrice * TURN_RETURN;
  for (let index = TURN_STEP; index + TURN_STEP < points.length; index += TURN_STEP) {
    const before = points[index - TURN_STEP];
    const middle = points[index];
    const after = points[index + TURN_STEP];
    if (!actual.has(before.time) || !actual.has(middle.time) || !actual.has(after.time)) continue;
    turnWindows++;
    const predicted = reversal(before.price, middle.price, after.price, minimumMove);
    if (predicted) turnsPredicted++;
    const turn = reversal(actual.get(before.time), actual.get(middle.time), actual.get(after.time), minimumMove);
    if (!turn) continue;
    turnsObserved++;
    if (turn === predicted) turnsMatched++;
  }

  const samples = track.actual.length;
  const ghostMae = samples ? ghostError / samples : null;
  const flatMae = samples ? flatError / samples : null;
  const nextHour = scoreNextHour(track, actual);
  return {
    samples, total: points.length - 1, ghostMae, flatMae,
    winner: samples ? winner(ghostMae, flatMae) : null,
    endpoint, turnWindows, turnsPredicted, turnsMatched, turnsObserved,
    ...(nextHour ? { nextHour } : {}),
  };
}

function updateState(state, { market, forecast, now, archives }) {
  if (!validTime(now)) return state;
  let changed = false;
  const canPin = freshMarket(market, now);
  const venues = { ...state.venues };
  for (const venue of VENUES) {
    const existing = venues[venue] ?? {};
    if (!Object.keys(existing).length && !(canPin && market.source === venue)) continue;
    const sameVenue = market?.source === venue && market.mode !== 'demo';
    const tracks = { ...existing };
    // The most recent row of a cached live response can be a partial candle.
    const marketBars = sameVenue ? (market.candles ?? []).slice(0, -1) : [];
    const prices = closedPrices([...marketBars, ...(archives?.[venue] ?? [])], now);
    for (const [horizon, policy] of Object.entries(HORIZONS)) {
      const prior = existing[horizon];
      let active = prior?.active ?? null;
      let latest = prior?.latest ?? null;
      if (active) {
        active = updateTrack(active, prices, now);
        if (active.status !== 'tracking') {
          latest = active;
          active = null;
        }
      }
      if (!active && canPin && market.source === venue && bucket(market.quoteAt) >= (latest?.endTime ?? 0)) {
        active = pinTrack(market, forecast?.[horizon], horizon, policy);
      }
      if (active !== (prior?.active ?? null) || latest !== (prior?.latest ?? null)) {
        tracks[horizon] = { active, latest };
        changed = true;
      }
    }
    venues[venue] = tracks;
  }
  return changed ? { ...state, venues } : state;
}

async function readState(path) {
  try {
    const state = JSON.parse(await readFile(path, 'utf8'));
    if (state?.version !== 1 || !state.venues || Array.isArray(state.venues)) {
      throw new Error('Unsupported Ghost path log format');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, venues: {} };
    throw error;
  }
}

async function writeState(path, state) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function createGhostPathTracker(file) {
  const path = resolve(file instanceof URL ? fileURLToPath(file) : file);
  let state = { version: 1, venues: {} };
  let loaded;
  let queue = Promise.resolve();

  function load() {
    loaded ??= readState(path).then(saved => { state = saved; }).catch(error => {
      loaded = undefined;
      throw error;
    });
    return loaded;
  }

  load().catch(() => {});
  return {
    update(input) {
      const update = queue.then(async () => {
        await load();
        const next = updateState(state, input);
        if (next === state) return;
        await writeState(path, next);
        state = next;
      });
      queue = update.catch(() => {});
      return update;
    },
    snapshot(market, now) {
      if (!VENUES.includes(market?.source)) return {};
      const tracks = state.venues[market.source] ?? {};
      const fresh = freshMarket(market, now);
      return Object.fromEntries(Object.entries(tracks).map(([horizon, { active, latest }]) => {
        const lastTime = active?.actual.at(-1)?.time ?? active?.quoteAt;
        const live = fresh && active && market.quoteAt > lastTime && market.quoteAt < active.endTime
          ? { time: market.quoteAt, price: market.price } : null;
        return [horizon, {
          active: active ? { ...active, live, score: scoreTrack(active) } : null,
          latest: latest ? { ...latest, live: null, score: scoreTrack(latest) } : null,
        }];
      }));
    },
  };
}
