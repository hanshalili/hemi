import { setImmediate } from 'node:timers/promises';
import { createForecaster } from './forecast.mjs';
import { collectFeatures } from './outcomes.mjs';

const BAR_SECONDS = 300;
const FEATURE_WINDOW_SECONDS = 24 * BAR_SECONDS;
const MIN_BOOTSTRAP_BARS = 145;
const HORIZONS = { '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800 };
const SIGNALS = new Set(['LONG', 'SHORT', 'NO SIGNAL']);
const MAX_TARGET_MOVE = 20;

const positive = value => Number.isFinite(value) && value > 0;
const hourlyBoundary = time => time % HORIZONS['1h'] === 0;
const percentChange = (target, origin) => 100 * (target / origin - 1);
const format = (value, precision = 2) => Number.isFinite(value) ? value.toFixed(precision) : 'unknown';

function direction(movePct, thresholdPct) {
  if (movePct === 0 || Math.abs(movePct) < thresholdPct) return 'NO SIGNAL';
  return movePct > 0 ? 'LONG' : 'SHORT';
}

function compoundReturn(candles) {
  return 100 * (candles.reduce((factor, bar) => factor * (1 + bar.returnPct / 100), 1) - 1);
}

function makeMessages({ horizon, features, prediction }) {
  const { candles, sentiment } = features;
  const recent = candles.slice(-6);
  const volumes = candles.map(bar => bar.volume);
  const meanVolume = volumes.reduce((total, volume) => total + volume, 0) / candles.length;
  const recentVolume = volumes.slice(-6).reduce((total, volume) => total + volume, 0) / recent.length;
  const meanRange = candles.reduce((total, bar) => total + bar.rangePct, 0) / candles.length;
  const momentum = [6, 12, 24].map(count => format(compoundReturn(candles.slice(-count)), 3)).join(', ');
  const changes = candles.slice(-12).map(bar => format(bar.returnPct, 3)).join(', ');
  const bodies = recent.map(bar => format(bar.bodyPct, 3)).join(', ');
  const patternRange = [prediction.low, prediction.high].map(price =>
    format(positive(price) ? percentChange(price, features.price) : null)).join(', ');
  const sentimentScore = positive(sentiment?.coverage) ? sentiment.score : null;
  return [{
    role: 'user',
    content: [
      'Estimate the signed BTC/USD percent move. Return exactly one JSON object with keys movePct then signal.',
      'Use LONG for a large rise, SHORT for a large fall, and NO SIGNAL inside the supplied threshold.',
      'The movePct value must be a signed number in percent with one decimal, including for NO SIGNAL.',
      `Horizon: ${horizon}. Last twelve 5m close changes (%): ${changes}.`,
      `Last six candle bodies (% of open): ${bodies}.`,
      `30m/1h/2h return (%): ${momentum}. Mean candle range (%): ${format(meanRange, 3)}.`,
      `Recent relative volume: ${format(meanVolume > 0 ? recentVolume / meanVolume : null)}.`,
      `Pattern move (%): ${format(prediction.movePct)}. Pattern range (%): ${patternRange}.`,
      `Volatility (%): ${format(prediction.volatilityPct)}. Agreement: ${format(prediction.agreement)}.`,
      `Pattern matches: ${format(prediction.matches, 0)}. Signal threshold (%): ${format(prediction.thresholdPct)}.`,
      `Sentiment: ${format(sentimentScore)}. Sentiment coverage: ${format(sentiment?.coverage)}.`,
    ].join('\n'),
  }];
}

function historyAt(market, now) {
  const unique = new Map();
  for (const bar of market.candles ?? []) {
    if (Number.isSafeInteger(bar?.time) && bar.time % BAR_SECONDS === 0 &&
        bar.time + BAR_SECONDS <= now && positive(bar.close)) {
      unique.set(bar.time, bar);
    }
  }
  return [...unique.values()].sort((left, right) => left.time - right.time);
}

export async function bootstrapHistoricalOutcomes({
  market, now = Math.floor(Date.now() / 1000), maxOrigins = 120,
} = {}) {
  if (market?.mode !== 'live' || !market.source || !Number.isInteger(maxOrigins) || maxOrigins < 1) return [];
  const history = historyAt(market, now);
  const origins = [];
  for (let index = MIN_BOOTSTRAP_BARS - 1; index < history.length; index++) {
    const anchor = history[index];
    const originClose = anchor.time + BAR_SECONDS;
    if (!hourlyBoundary(originClose)) continue;

    const targets = {};
    for (const [horizon, seconds] of Object.entries(HORIZONS)) {
      const future = history[index + seconds / BAR_SECONDS];
      // One example per forecast interval. Exact index and time exclude gaps in the label period.
      if (originClose % seconds === 0 && future?.time === anchor.time + seconds) targets[horizon] = future;
    }
    if (Object.keys(targets).length) origins.push({ index, anchor, originClose, targets });
  }

  const replay = createForecaster();
  const rows = [];
  for (const { index, anchor, originClose, targets } of origins.slice(-maxOrigins)) {
    const quoteAt = originClose - 1;
    const marketAtOrigin = { ...market, candles: history.slice(0, index + 1), quoteAt, price: anchor.close };
    const historicalSentiment = { score: null, coverage: 0, sources: [] };
    const features = collectFeatures(marketAtOrigin, historicalSentiment, anchor.time, quoteAt);
    if (!features) continue;

    const { forecast } = replay({ ...marketAtOrigin, now: originClose, sentiment: 0 });
    for (const [horizon, future] of Object.entries(targets)) {
      const { points: _points, reason: _reason, ...prediction } = forecast[horizon];
      const movePct = percentChange(future.close, features.price);
      rows.push({
        id: `${market.source}:${horizon}:${Math.floor(quoteAt / HORIZONS[horizon])}`,
        venue: market.source,
        origin: 'historical',
        horizon,
        observedAt: originClose,
        targetTime: future.time,
        features,
        prediction,
        outcome: {
          close: future.close,
          movePct,
          signal: direction(movePct, prediction.thresholdPct),
          settledAt: future.time + BAR_SECONDS,
        },
      });
    }

    // The replay shares the Node process with the dashboard.
    await setImmediate();
  }
  return rows;
}

function eligible(row, now) {
  const { outcome, observedAt, targetTime, features, prediction } = row;
  return typeof row.id === 'string' && Object.hasOwn(HORIZONS, row.horizon) &&
    Number.isSafeInteger(observedAt) && Number.isSafeInteger(targetTime) && targetTime > observedAt &&
    Number.isSafeInteger(outcome?.settledAt) && outcome.settledAt >= targetTime + BAR_SECONDS &&
    outcome.settledAt <= now && Number.isFinite(outcome.movePct) && Math.abs(outcome.movePct) <= MAX_TARGET_MOVE &&
    positive(outcome.close) && SIGNALS.has(outcome.signal) &&
    positive(features?.price) && features.candles?.length === 24 &&
    Number.isFinite(prediction?.movePct) && positive(prediction?.thresholdPct);
}

function trainingRow(row, includeAnswer) {
  const messages = makeMessages(row);
  if (includeAnswer) {
    const target = Math.round(row.outcome.movePct * 10) / 10;
    // Preserve full-precision labels for testing. Skip ambiguous rounded supervised answers.
    if (direction(target, Number(format(row.prediction.thresholdPct))) !== row.outcome.signal) return null;
    messages.push({
      role: 'assistant',
      content: `{"movePct":${target.toFixed(1)},"signal":"${row.outcome.signal}"}`,
    });
  }
  const prediction = { ...row.prediction, signal: row.prediction.candidateSignal ?? row.prediction.signal };
  return { ...row, prediction, messages };
}

function splitChronologically(rows) {
  const times = [...new Set(rows.map(row => row.observedAt))];
  const validStart = times[Math.floor(times.length * .7)];
  const testStart = times[Math.floor(times.length * .85)];
  const train = [];
  const valid = [];
  const test = [];

  // Purge labels that would overlap the features of the next chronological split.
  for (const row of rows) {
    if (row.observedAt >= testStart) test.push(trainingRow(row, false));
    else if (row.observedAt >= validStart && row.outcome.settledAt <= testStart - FEATURE_WINDOW_SECONDS) {
      valid.push(trainingRow(row, true));
    } else if (row.observedAt < validStart && row.outcome.settledAt <= validStart - FEATURE_WINDOW_SECONDS) {
      train.push(trainingRow(row, true));
    }
  }

  return { train: train.filter(Boolean), valid: valid.filter(Boolean), test };
}

function buildLiveFit(rows, live) {
  const liveTrain = live.map(row => trainingRow(row, true)).filter(Boolean);
  if (!liveTrain.length) return null;

  const featureStart = Math.min(...liveTrain.map(row => {
    const quoteAt = Number.isSafeInteger(row.features.quoteAt) ? row.features.quoteAt : row.observedAt;
    return Math.floor(quoteAt / BAR_SECONDS) * BAR_SECONDS - FEATURE_WINDOW_SECONDS;
  }));
  const historical = rows.filter(row => row.origin === 'historical' && row.outcome.settledAt <= featureStart);
  const baseline = splitChronologically(historical);

  // The historical validation fold measures fit. Approval requires later held-out outcomes.
  return {
    train: [...baseline.train, ...liveTrain],
    valid: baseline.valid,
    liveTrainingExamples: liveTrain.length,
    promotionEligible: false,
  };
}

export function buildTrainingDataset({
  historical = [], liveRows = [], now = Math.floor(Date.now() / 1000),
} = {}) {
  const byId = new Map();
  for (const row of historical) {
    if (eligible(row, now)) byId.set(row.id, { ...row, origin: 'historical' });
  }
  for (const row of liveRows) {
    if (!eligible(row, now)) continue;
    const version = row.prediction.modelVersion;
    const suffix = version ? `:${version}` : '';
    const slot = suffix && row.id.endsWith(suffix) ? row.id.slice(0, -suffix.length) : row.id;
    const previous = byId.get(slot);
    if (previous?.origin !== 'live' || row.observedAt >= previous.observedAt) byId.set(slot, { ...row, origin: 'live' });
  }

  const rows = [...byId.values()].sort((left, right) =>
    left.observedAt - right.observedAt || left.targetTime - right.targetTime || left.id.localeCompare(right.id));
  const live = rows.filter(row => row.origin === 'live');
  return {
    ...splitChronologically(rows),
    liveCount: live.length,
    bootstrapCount: rows.length - live.length,
    liveFit: buildLiveFit(rows, live),
  };
}

export function buildPredictionRequests({
  market, sentiment, forecast, now = Math.floor(Date.now() / 1000),
} = {}) {
  const quoteAt = market?.quoteAt;
  if (market?.mode !== 'live' || !positive(market.price) ||
      !Number.isSafeInteger(quoteAt) || quoteAt > now || now - quoteAt > 45) return [];

  const bucket = Math.floor(quoteAt / BAR_SECONDS) * BAR_SECONDS;
  const features = collectFeatures(market, sentiment, bucket, quoteAt);
  if (!features) return [];

  return Object.entries(HORIZONS).flatMap(([horizon, seconds]) => {
    const prediction = forecast?.[horizon];
    if (!Number.isFinite(prediction?.movePct) || !positive(prediction?.thresholdPct) ||
        prediction.points?.[0]?.time !== bucket || prediction.points?.at(-1)?.time !== bucket + seconds) return [];
    return [{ id: horizon, messages: makeMessages({ features, prediction, horizon }) }];
  });
}
