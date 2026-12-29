import { createVolatilityModel } from './range-model.mjs';

const BAR_SECONDS = 300;
const HOUR_STEPS = 12;
const MOMENTUM_STEPS = 3;
const HISTORY_LIMIT = 8_640;
const LOOKBACK = 4 * HOUR_STEPS;
const MIN_REPLAY_ORIGINS = 96;
const INTERVAL_COVERAGE = 0.8;
const VOLATILITY_FLOOR = 0.02;
export const NEXT_HOUR_VERSION = 'hour-indicators-v2';

const finitePrice = price => Number.isFinite(price) && price > 0;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const bucket = seconds => Math.floor(seconds / BAR_SECONDS) * BAR_SECONDS;
const sum = values => values.reduce((total, value) => total + value, 0);
const dot = (left, right) => sum(left.map((value, index) => value * right[index]));
const volatilityPct = returns => 100 * Math.sqrt(sum(returns.map(value => value ** 2)));
const VARIANCE_WEIGHTS = Array.from({ length: LOOKBACK }, (_, offset) => 2 ** ((offset + 1 - LOOKBACK) / HOUR_STEPS));
const TOTAL_VARIANCE_WEIGHT = sum(VARIANCE_WEIGHTS);

function closedHistory(candles, startTime) {
  const byTime = new Map();
  let currentPresent = false;
  for (const bar of candles ?? []) {
    if (!Number.isSafeInteger(bar?.time) || bar.time % BAR_SECONDS || !finitePrice(bar.close)) continue;
    if (bar.time === startTime) currentPresent = true;
    if (bar.time < startTime) byTime.set(bar.time, bar);
  }
  // With a cached feed, the newest bar can still be partial after its nominal end.
  if (!currentPresent || !byTime.has(startTime - BAR_SECONDS)) return null;
  return [...byTime.values()].sort((left, right) => left.time - right.time).slice(-HISTORY_LIMIT);
}

function marketFeatures(bars, logs, index) {
  const begin = index - LOOKBACK;
  if (begin < 0 || bars[index].time - bars[begin].time !== LOOKBACK * BAR_SECONDS) return null;

  const returns = logs.slice(begin + 1, index + 1).map((price, offset) => price - logs[begin + offset]);
  const recent = returns.slice(-MOMENTUM_STEPS);
  const lastHour = returns.slice(-HOUR_STEPS);
  const lastHourVol = volatilityPct(lastHour);
  const fourHourVol = volatilityPct(returns) / Math.sqrt(LOOKBACK / HOUR_STEPS);
  const momentumScale = Math.max(VOLATILITY_FLOOR, fourHourVol * Math.sqrt(MOMENTUM_STEPS / HOUR_STEPS));
  const shortMove = 100 * sum(recent);
  const previousMove = 100 * sum(lastHour.slice(0, -MOMENTUM_STEPS));

  const volume = bars.slice(index - HOUR_STEPS + 1, index + 1)
    .map(bar => Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0);
  const meanVolume = sum(volume) / HOUR_STEPS;
  const recentVolume = volume.slice(-MOMENTUM_STEPS);
  const weights = meanVolume > 0 ? recentVolume.map(value => clamp(value / meanVolume, 0.25, 4)) : [1, 1, 1];
  const weightedMove = 100 * MOMENTUM_STEPS * dot(weights, recent) / sum(weights);

  const weightedVariance = dot(VARIANCE_WEIGHTS, returns.map(value => value ** 2)) / TOTAL_VARIANCE_WEIGHT;
  const ewmaVol = 100 * Math.sqrt(HOUR_STEPS * weightedVariance);
  return {
    momentumScale, lastHourVol, fourHourVol, ewmaVol,
    x: [shortMove, previousMove / Math.sqrt(3), weightedMove - shortMove]
      .map(value => clamp(value / momentumScale, -3, 3)),
  };
}

function longRunVolatility(volatilityAfter, index) {
  const volatility = volatilityAfter(index, '1h');
  return volatility === null ? null : 100 * volatility;
}

function hourlySamples(bars, logs, volatilityAfter) {
  const samples = [];
  for (let index = LOOKBACK; index + HOUR_STEPS < bars.length; index++) {
    const later = index + HOUR_STEPS;
    // Adjacent sample windows share a boundary but never the returns being scored.
    if ((bars[index].time + BAR_SECONDS) % 3600 || bars[later].time - bars[index].time !== 3600) continue;
    const features = marketFeatures(bars, logs, index);
    if (!features) continue;
    const returns = logs.slice(index + 1, later + 1).map((price, offset) => price - logs[index + offset]);
    samples.push({
      ...features,
      longRunVol: longRunVolatility(volatilityAfter, index),
      momentum: 100 * Math.expm1(logs[index + MOMENTUM_STEPS] - logs[index]),
      volatility: volatilityPct(returns),
    });
  }
  return samples;
}

function fitMomentum(samples) {
  const width = samples[0].x.length;
  const matrix = Array.from({ length: width }, () => Array(width + 1).fill(0));
  for (const { x, momentum, momentumScale } of samples) {
    const outcome = clamp(momentum / momentumScale, -3, 3);
    for (let row = 0; row < width; row++) {
      matrix[row][width] += x[row] * outcome;
      for (let col = 0; col < width; col++) matrix[row][col] += x[row] * x[col];
    }
  }

  // The positive ridge term keeps the normal equations invertible even for constant prices.
  for (let row = 0; row < width; row++) matrix[row][row] += 0.15 * samples.length;
  for (let col = 0; col < width; col++) {
    const diagonal = matrix[col][col];
    matrix[col] = matrix[col].map(value => value / diagonal);
    for (let row = 0; row < width; row++) {
      if (row === col) continue;
      const factor = matrix[row][col];
      matrix[row] = matrix[row].map((value, index) => value - factor * matrix[col][index]);
    }
  }
  return matrix.map(row => row[width]);
}

const momentumBaseline = { method: 'flat', predict: () => 0 };
const volatilityBaseline = { method: 'last-hour', predict: features => features.lastHourVol };
const error = (rows, model, outcome) => sum(rows.map(features => Math.abs(features[outcome] - model.predict(features)))) / rows.length;

function evaluate(candidates, [selection, calibration, test], outcome, scale, features) {
  const baseline = candidates[0];
  const baselineSelection = error(selection, baseline, outcome);
  let selected = baseline;
  let lowest = baselineSelection;
  for (const candidate of candidates.slice(1)) {
    const candidateError = error(selection, candidate, outcome);
    if (candidateError < lowest && candidateError <= 0.98 * baselineSelection) {
      selected = candidate;
      lowest = candidateError;
    }
  }
  const residuals = calibration.map(row => Math.abs(row[outcome] - selected.predict(row)) / scale(row))
    .sort((left, right) => left - right);
  const quantileIndex = Math.min(residuals.length, Math.ceil((residuals.length + 1) * INTERVAL_COVERAGE)) - 1;
  const multiplier = residuals[quantileIndex];
  const covered = test.filter(row => Math.abs(row[outcome] - selected.predict(row)) <= multiplier * scale(row)).length;
  return {
    method: selected.method,
    estimate: selected.predict(features),
    radius: multiplier * scale(features),
    baselinePct: baseline.predict(features),
    replay: {
      samples: test.length, maePct: error(test, selected, outcome), baselineMaePct: error(test, baseline, outcome),
      intervalCoveragePct: 100 * covered / test.length,
    },
  };
}

function insufficient(model, features) {
  return {
    method: model.method,
    estimate: model.predict(features),
    radius: null,
    baselinePct: model.predict(features),
    replay: { samples: 0, maePct: null, baselineMaePct: null, intervalCoveragePct: null },
  };
}

function nextHour(bars, source, startTime) {
  const logs = bars.map(bar => Math.log(bar.close));
  const features = marketFeatures(bars, logs, bars.length - 1);
  if (!features) return null;
  const volatilityAfter = createVolatilityModel(bars);
  features.longRunVol = longRunVolatility(volatilityAfter, bars.length - 1);
  const samples = hourlySamples(bars, logs, volatilityAfter);
  let momentum = insufficient(momentumBaseline, features);
  let volatility = insufficient(volatilityBaseline, features);
  if (samples.length >= MIN_REPLAY_ORIGINS) {
    const split = Math.floor(samples.length * 0.50);
    const calibrationStart = Math.floor(samples.length * 0.65);
    const testStart = Math.floor(samples.length * 0.80);
    const blocks = [samples.slice(split, calibrationStart), samples.slice(calibrationStart, testStart), samples.slice(testStart)];
    const coefficients = fitMomentum(samples.slice(0, split));
    const fittedMove = row => row.momentumScale * clamp(dot(row.x, coefficients), -2, 2);
    momentum = evaluate([
      momentumBaseline,
      { method: 'damped-volume-momentum', predict: row => 0.5 * fittedMove(row) },
      { method: 'volume-momentum', predict: fittedMove },
    ], blocks, 'momentum', row => row.momentumScale, features);
    // The long-run model needs a week of candles before every window it is compared on.
    const longRunReady = features.longRunVol !== null && blocks.flat().every(row => row.longRunVol !== null);
    volatility = evaluate([
      volatilityBaseline,
      { method: 'weighted-recent-volatility', predict: row => row.ewmaVol },
      { method: 'multi-window-volatility', predict: row => Math.sqrt(0.30 * row.lastHourVol ** 2 + 0.35 * row.fourHourVol ** 2 + 0.35 * row.ewmaVol ** 2) },
      ...(longRunReady ? [{ method: 'long-run-volatility', predict: row => row.longRunVol }] : []),
    ], blocks, 'volatility', row => Math.max(VOLATILITY_FLOOR, row.fourHourVol), features);
  }

  const momentumLow = momentum.radius === null ? null : momentum.estimate - momentum.radius;
  const momentumHigh = momentum.radius === null ? null : momentum.estimate + momentum.radius;
  const direction = momentumLow > 0 ? 'up' : momentumHigh < 0 ? 'down' : 'mixed';
  return {
    version: NEXT_HOUR_VERSION, source, startTime,
    momentum: {
      seconds: MOMENTUM_STEPS * BAR_SECONDS, returnPct: momentum.estimate, direction,
      lowerPct: momentumLow, upperPct: momentumHigh, method: momentum.method,
      baselinePct: momentum.baselinePct, replay: momentum.replay,
    },
    volatility: {
      seconds: HOUR_STEPS * BAR_SECONDS, pct: volatility.estimate, method: volatility.method,
      lowerPct: volatility.radius === null ? null : Math.max(0, volatility.estimate - volatility.radius),
      upperPct: volatility.radius === null ? null : volatility.estimate + volatility.radius,
      baselinePct: volatility.baselinePct, replay: volatility.replay,
    },
  };
}

export function createNextHourForecaster() {
  const cache = new Map();
  return (market, now) => {
    if (market?.mode !== 'live' || !Number.isSafeInteger(now) || !market.source ||
        !Number.isSafeInteger(market.quoteAt) || market.quoteAt > now || now - market.quoteAt > 45) return null;
    const startTime = bucket(now);
    if (bucket(market.quoteAt) !== startTime) return null;
    const previous = cache.get(market.source);
    if (previous?.input === market.candles && previous.startTime === startTime) return previous.result;
    const bars = closedHistory(market.candles, startTime);
    if (!bars) return null;
    const unchanged = previous?.startTime === startTime && previous.bars.length === bars.length &&
      bars.every((bar, index) => bar.time === previous.bars[index].time && bar.close === previous.bars[index].close && bar.volume === previous.bars[index].volume);
    const result = unchanged ? previous.result : nextHour(bars, market.source, startTime);
    cache.set(market.source, { startTime, input: market.candles, bars, result });
    return result;
  };
}
