import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_QUOTE_AGE = 15;
const TARGET_TOLERANCE = 15;
const MAX_PENDING = 32;
const MAX_SETTLED = 512;
const SCORE_WINDOW = 48;
const MIN_BASELINE_SAMPLES = 24;
const MIN_DIRECTION_CALLS = 12;
const DIRECTIONS = ['LONG', 'SHORT'];
const VENUE = /^[a-z0-9_-]{1,40}$/i;

const isPrice = value => Number.isFinite(value) && value > 0;
const changePct = (target, origin) => 100 * (target / origin - 1);
const mean = values => values.reduce((total, value) => total + value, 0) / values.length;

function direction(move, threshold) {
  if (move === 0 || Math.abs(move) < threshold) return 'NO SIGNAL';
  return move > 0 ? 'LONG' : 'SHORT';
}

function lowerPrecisionBound(correct, count) {
  const z = 1.96;
  const zSquared = z ** 2;
  const precision = correct / count;
  const center = precision + zSquared / (2 * count);
  const margin = z * Math.sqrt(precision * (1 - precision) / count + zSquared / (4 * count ** 2));
  return (center - margin) / (1 + zSquared / count);
}

function directionStats(rows, signal) {
  const calls = rows.filter(row => row.prediction.candidateSignal === signal);
  const correct = calls.filter(row => row.outcome.signal === signal).length;
  return { correct, calls: calls.length, precision: calls.length ? correct / calls.length : null };
}

function summarize(state, venue) {
  const settled = venue ? state.settled.filter(row => row.venue === venue) : state.settled;
  const pending = venue ? state.pending.filter(row => row.venue === venue) : state.pending;
  const rows = settled.slice(-SCORE_WINDOW);
  const meanAbsoluteErrorPct = rows.length
    ? mean(rows.map(row => Math.abs(row.prediction.movePct - row.outcome.movePct))) : null;
  const baselineMeanAbsoluteErrorPct = rows.length ? mean(rows.map(row => Math.abs(row.outcome.movePct))) : null;
  const directionalRows = rows.filter(row => row.prediction.movePct !== 0 && row.outcome.movePct !== 0);
  const correctDirection = directionalRows.filter(row => Math.sign(row.prediction.movePct) === Math.sign(row.outcome.movePct)).length;
  const long = directionStats(rows, 'LONG');
  const short = directionStats(rows, 'SHORT');
  const sameVenue = rows.every(row => row.venue === rows[0].venue);
  const beatsBaseline = sameVenue && rows.length >= MIN_BASELINE_SAMPLES && baselineMeanAbsoluteErrorPct > 0 &&
    meanAbsoluteErrorPct <= baselineMeanAbsoluteErrorPct * 0.95;
  const approvedDirections = beatsBaseline ? DIRECTIONS.filter((_, index) => {
    const stats = [long, short][index];
    return stats.calls >= MIN_DIRECTION_CALLS && stats.precision >= 0.75 &&
      lowerPrecisionBound(stats.correct, stats.calls) > 0.5;
  }) : [];

  return {
    horizonSeconds: state.horizonSeconds,
    settled: settled.length,
    pending: pending.length,
    samples: rows.length,
    meanAbsoluteErrorPct,
    baselineMeanAbsoluteErrorPct,
    directionSamples: directionalRows.length,
    directionAccuracy: directionalRows.length ? correctDirection / directionalRows.length : null,
    longSignals: long.calls,
    longCorrect: long.correct,
    longPrecision: long.precision,
    shortSignals: short.calls,
    shortCorrect: short.correct,
    shortPrecision: short.precision,
    approvedDirections,
    lastSettledAt: rows.at(-1)?.outcome.observedAt ?? null,
    nextTargetAt: pending.length ? Math.min(...pending.map(row => row.targetAt)) : null,
  };
}

function observedQuote(market, now) {
  if (market?.mode !== 'live' || typeof market.source !== 'string' || !VENUE.test(market.source) ||
      !isPrice(market.price) || !Number.isSafeInteger(market.quoteAt) || market.quoteAt <= 0 ||
      market.quoteAt > now || now - market.quoteAt > MAX_QUOTE_AGE) return null;
  return { venue: market.source, price: market.price, quoteAt: market.quoteAt, observedAt: now };
}

function capture(quote, estimate, horizonSeconds) {
  const points = estimate?.points;
  if (!Array.isArray(points) || points.length < 2) return null;
  const start = points[0];
  const terminal = points.at(-1);
  const targetAt = quote.quoteAt + horizonSeconds;
  const thresholdPct = estimate?.thresholdPct;
  if (start?.time !== quote.quoteAt || terminal?.time !== targetAt ||
      !isPrice(start.price) || !isPrice(terminal.price) || Math.abs(start.price / quote.price - 1) > 1e-8 ||
      !Number.isFinite(thresholdPct) || thresholdPct <= 0) return null;
  const movePct = changePct(terminal.price, quote.price);
  if (!Number.isFinite(movePct)) return null;
  const candidate = estimate.candidateSignal ?? estimate.signal;
  return {
    ...quote,
    targetAt,
    prediction: {
      movePct,
      thresholdPct,
      candidateSignal: direction(movePct, thresholdPct) === candidate ? candidate : 'NO SIGNAL',
    },
  };
}

function settle(row, quote) {
  const movePct = changePct(quote.price, row.price);
  return {
    ...row,
    outcome: {
      price: quote.price,
      quoteAt: quote.quoteAt,
      observedAt: quote.observedAt,
      movePct,
      signal: direction(movePct, row.prediction.thresholdPct),
    },
  };
}

function advance(state, { market, forecast, now }) {
  if (!Number.isFinite(now)) return state;
  now = Math.floor(now);
  const quote = observedQuote(market, now);
  const pending = [];
  const completed = [];
  for (const row of state.pending) {
    // Settlement uses the quote timestamp. A small processing lag does not change the target window.
    if (quote?.venue === row.venue && quote.quoteAt >= row.targetAt) {
      if (quote.quoteAt <= row.targetAt + TARGET_TOLERANCE) completed.push(settle(row, quote));
    } else if (now <= row.targetAt + TARGET_TOLERANCE + MAX_QUOTE_AGE) pending.push(row);
  }

  const settled = completed.length ? [...state.settled, ...completed].slice(-MAX_SETTLED) : state.settled;
  if (quote && market.minuteMode === 'live') {
    const sameVenuePending = pending.some(row => row.venue === quote.venue);
    const previous = settled.findLast(row => row.venue === quote.venue);
    const nextOrigin = previous?.outcome.quoteAt ?? 0;
    if (!sameVenuePending && quote.quoteAt >= nextOrigin) {
      const row = capture(quote, forecast, state.horizonSeconds);
      if (row) pending.push(row);
    }
  }

  if (!completed.length && pending.length === state.pending.length &&
      pending.every((row, index) => row === state.pending[index])) return state;
  return { ...state, pending: pending.slice(-MAX_PENDING), settled };
}

async function loadState(path, initial) {
  let contents;
  try {
    contents = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return initial;
    throw error;
  }
  const saved = JSON.parse(contents);
  if (saved?.version !== initial.version || saved.horizonSeconds !== initial.horizonSeconds ||
      !Array.isArray(saved.pending) || !Array.isArray(saved.settled)) throw new Error('Unsupported short outcome log format');
  return { ...saved, pending: saved.pending.slice(-MAX_PENDING), settled: saved.settled.slice(-MAX_SETTLED) };
}

async function storeState(path, state) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export function createShortOutcomeTracker(filePath, { horizonSeconds = 300 } = {}) {
  if (!Number.isSafeInteger(horizonSeconds) || horizonSeconds < 60 || horizonSeconds > 3600) {
    throw new RangeError('Invalid short forecast horizon');
  }
  const path = resolve(filePath instanceof URL ? fileURLToPath(filePath) : filePath);
  const initial = { version: 1, horizonSeconds, pending: [], settled: [] };
  let state = initial;
  let loaded;

  function load() {
    loaded ??= loadState(path, initial).then(saved => { state = saved; }).catch(error => {
      loaded = undefined;
      throw error;
    });
    return loaded;
  }

  let queue = load().catch(() => {});
  const status = venue => summarize(state, venue);
  return {
    update(input) {
      const update = queue.then(async () => {
        await load();
        const next = advance(state, input);
        if (next !== state) {
          await storeState(path, next);
          state = next;
        }
        return status(input.market?.source);
      });
      queue = update.catch(() => {});
      return update;
    },
    status,
  };
}
