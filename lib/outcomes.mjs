import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BAR_SECONDS = 300;
const FEATURE_BARS = 24;
const HORIZONS = { '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800 };
const MAX_PENDING = 128;
const MAX_SETTLED = 4096;
const OUTCOME_EXPIRY = 48 * 3600;
const SENTIMENT_SOURCES = ['reddit', 'news', 'x'];
const IDENTIFIER = /^[a-z0-9_-]{1,40}$/i;
const SIGNALS = new Set(['LONG', 'SHORT', 'NO SIGNAL']);

const round = value => Number.isFinite(value) ? Number(value.toFixed(6)) : null;
const changePct = (price, base) => 100 * (price / base - 1);
const isPrice = price => Number.isFinite(price) && price > 0;

async function loadState(path) {
  let contents;
  try {
    contents = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, pending: [], settled: [] };
    throw error;
  }
  const saved = JSON.parse(contents);
  if (saved?.version !== 1 || !Array.isArray(saved.pending) || !Array.isArray(saved.settled)) {
    throw new Error('Unsupported outcome log format');
  }
  return saved;
}

async function storeState(path, state) {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temporaryPath, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => {});
  }
}

export function collectFeatures(market, sentiment, bucket, quoteAt) {
  const bars = market.candles.filter(candle => candle.time <= bucket).slice(-(FEATURE_BARS + 1));
  if (bars.length !== FEATURE_BARS + 1 || bars.at(-1).time !== bucket) return null;
  if (bars.some((bar, index) => (
    (index > 0 && bar.time !== bars[index - 1].time + BAR_SECONDS) ||
    ![bar.open, bar.high, bar.low, bar.close].every(isPrice) ||
    !Number.isFinite(bar.volume) || bar.volume < 0
  ))) return null;

  return {
    quoteAt,
    price: round(market.price),
    candles: bars.slice(1).map((bar, index) => ({
      returnPct: round(changePct(bar.close, bars[index].close)),
      bodyPct: round(changePct(bar.close, bar.open)),
      rangePct: round(changePct(bar.high, bar.low)),
      volume: round(bar.volume)
    })),
    sentiment: {
      score: round(sentiment?.score),
      coverage: round(sentiment?.coverage),
      sources: Object.fromEntries((sentiment?.sources ?? [])
        .filter(source => SENTIMENT_SOURCES.includes(source.id) && source.status !== 'demo')
        .map(source => [source.id, {
          score: round(source.score),
          weight: round(source.weight),
          count: round(source.count),
          updatedAt: round(source.updatedAt)
        }]))
    }
  };
}

function closedPrices(market, archives, now) {
  const byVenue = new Map();
  if (market?.mode !== 'demo' && IDENTIFIER.test(market?.source ?? '') && Array.isArray(market.candles)) {
    byVenue.set(market.source, market.candles.slice(0, -1));
  }
  const sources = new Set([...byVenue.keys(), ...Object.keys(archives)]);
  return new Map([...sources].map(venue => [venue, new Map([
    ...(byVenue.get(venue) ?? []), ...(Object.hasOwn(archives, venue) ? archives[venue] : []),
  ].filter(bar => Number.isSafeInteger(bar.time) && bar.time + BAR_SECONDS <= now && isPrice(bar.close))
    .map(bar => [bar.time, bar.close]))]));
}

function updateState(state, { market, sentiment, forecast, now, archives = {} }) {
  if (!Number.isFinite(now)) return state;
  const { source: venue, price, quoteAt } = market ?? {};
  const observedAt = Math.floor(now);
  const closed = state.pending.some(row => row.targetTime + BAR_SECONDS <= now)
    ? closedPrices(market, archives, now) : new Map();
  const settled = [...state.settled];
  const pending = [];

  for (const row of state.pending) {
    if (row.targetTime + BAR_SECONDS + OUTCOME_EXPIRY < now) continue;
    const close = closed.get(row.venue)?.get(row.targetTime);
    if (close === undefined) {
      pending.push(row);
      continue;
    }

    const movePct = changePct(close, row.features.price);
    const outcome = Math.abs(movePct) < row.prediction.thresholdPct || movePct === 0
      ? 'NO SIGNAL' : movePct > 0 ? 'LONG' : 'SHORT';
    settled.push({
      ...row,
      outcome: { close: round(close), movePct: round(movePct), signal: outcome, settledAt: observedAt }
    });
  }

  if (market?.mode === 'live' && IDENTIFIER.test(venue ?? '') && Array.isArray(market.candles) &&
      isPrice(price) && Number.isSafeInteger(quoteAt) && quoteAt <= now && now - quoteAt <= 45) {
    const bucket = Math.floor(quoteAt / BAR_SECONDS) * BAR_SECONDS;
    const existing = new Set([...pending, ...settled].map(row => row.id));
    let features;
    for (const [horizon, seconds] of Object.entries(HORIZONS)) {
      const slot = Math.floor(quoteAt / seconds);
      const prediction = forecast?.[horizon];
      const version = typeof prediction?.modelVersion === 'string' && IDENTIFIER.test(prediction.modelVersion)
        ? prediction.modelVersion : null;
      const id = `${venue}:${horizon}:${slot}${version ? `:${version}` : ''}`;
      if (existing.has(id) || !Number.isFinite(prediction?.movePct) ||
          !Number.isFinite(prediction?.thresholdPct) || prediction.thresholdPct <= 0 ||
          prediction.points?.[0]?.time !== bucket || prediction.points?.at(-1)?.time !== bucket + seconds) continue;
      if (features === undefined) features = collectFeatures(market, sentiment, bucket, quoteAt);
      if (!features) break;
      pending.push({
        id,
        venue,
        horizon,
        observedAt,
        targetTime: bucket + seconds,
        features,
        prediction: {
          movePct: round(prediction.movePct),
          thresholdPct: round(prediction.thresholdPct),
          volatilityPct: round(prediction.volatilityPct),
          agreement: round(prediction.agreement),
          matches: round(prediction.matches),
          target: round(prediction.target),
          low: round(prediction.low),
          high: round(prediction.high),
          signal: SIGNALS.has(prediction.signal) ? prediction.signal : null,
          candidateSignal: SIGNALS.has(prediction.candidateSignal) ? prediction.candidateSignal : null,
          modelVersion: version,
          ...(prediction.range && { range: {
            low: round(prediction.range.low), high: round(prediction.range.high), version: prediction.range.version,
          } }),
        }
      });
    }
  }

  if (settled.length === state.settled.length && pending.length === state.pending.length &&
      pending.every((row, index) => row === state.pending[index])) return state;

  settled.sort((first, second) => first.observedAt - second.observedAt ||
    first.targetTime - second.targetTime || first.id.localeCompare(second.id));
  return { version: 1, pending: pending.slice(-MAX_PENDING), settled: settled.slice(-MAX_SETTLED) };
}

export function createOutcomeTracker(filePath) {
  const path = resolve(filePath instanceof URL ? fileURLToPath(filePath) : filePath);
  let state = { version: 1, pending: [], settled: [] };
  let loaded;

  function load() {
    loaded ??= loadState(path).then(saved => { state = saved; }).catch(error => {
      loaded = undefined;
      throw error;
    });
    return loaded;
  }

  let queue = load().catch(() => {});
  const status = () => ({ settled: state.settled.length, pending: state.pending.length });

  return {
    update(input) {
      const update = queue.then(async () => {
        await load();
        const next = updateState(state, input);
        if (next !== state) {
          await storeState(path, next);
          state = next;
        }
        return status();
      });
      queue = update.catch(() => {});
      return update;
    },
    status,
    settled: () => state.settled,
  };
}
