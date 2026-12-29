import { RANGE_MODEL_VERSION } from './range-model.mjs';

const HORIZONS = ['1h', '2h', '4h', '8h'];
const BAR_SECONDS = 300;
const RECENT_SECONDS = 30 * 86_400;
const MAX_SAMPLES = 64;
const MIN_SAMPLES = 24;
const MIN_MAE_IMPROVEMENT = 3;
const MIN_DIRECTION_CALLS = 8;
const MIN_PRECISION = 0.75;
const CONFIDENCE_Z = 1.959963984540054;
const DIRECTIONS = ['LONG', 'SHORT'];

const isPrice = value => Number.isFinite(value) && value > 0;

export function compareGhostPrices({ price, forecast, actual }) {
  if (![price, forecast, actual].every(isPrice)) return null;
  const forecastMovePct = (forecast / price - 1) * 100;
  const actualMovePct = (actual / price - 1) * 100;
  const forecastErrorPct = Math.abs(forecast - actual) / price * 100;
  const flatErrorPct = Math.abs(price - actual) / price * 100;
  if (![forecastMovePct, actualMovePct, forecastErrorPct, flatErrorPct].every(Number.isFinite)) return null;
  return {
    price, forecast, actual, forecastMovePct, actualMovePct, forecastErrorPct, flatErrorPct,
    beatsFlat: forecastErrorPct < flatErrorPct,
  };
}

function signOf(move, threshold) {
  if (Math.abs(move) < threshold || move === 0) return 'NO SIGNAL';
  return move > 0 ? 'LONG' : 'SHORT';
}

function verifiedOutcome(row, now) {
  const quoteAt = row.features?.quoteAt;
  const closeAt = row.targetTime + BAR_SECONDS;
  const settledAt = row.outcome?.settledAt;
  if (typeof row.id !== 'string' || !Number.isSafeInteger(quoteAt) || !Number.isSafeInteger(row.observedAt) ||
      !Number.isSafeInteger(closeAt) || !Number.isSafeInteger(settledAt) ||
      quoteAt > row.observedAt || row.observedAt >= closeAt || closeAt < now - RECENT_SECONDS ||
      closeAt > settledAt || settledAt > now) return null;
  const { thresholdPct, candidateSignal, target } = row.prediction;
  if (!Number.isFinite(thresholdPct) || thresholdPct <= 0) return null;
  const result = compareGhostPrices({ price: row.features.price, forecast: target, actual: row.outcome.close });
  if (!result) return null;
  const predictedDirection = signOf(result.forecastMovePct, thresholdPct);
  const { range } = row.prediction;
  const ranged = range?.version === RANGE_MODEL_VERSION && isPrice(range.low) && isPrice(range.high);
  return {
    ...result,
    insideRange: ranged ? result.actual >= range.low && result.actual <= range.high : null,
    id: row.id,
    quoteAt,
    closeAt,
    settledAt,
    actualSignal: signOf(result.actualMovePct, thresholdPct),
    candidate: candidateSignal === predictedDirection ? candidateSignal : 'NO SIGNAL',
  };
}

function separateWindows(rows) {
  const ordered = rows.sort((a, b) => b.quoteAt - a.quoteAt || a.closeAt - b.closeAt || a.id.localeCompare(b.id));
  const selected = [];
  const ids = new Set();
  let nextStart = Infinity;
  for (const row of ordered) {
    if (row.closeAt > nextStart || ids.has(row.id)) continue;
    selected.push(row);
    ids.add(row.id);
    nextStart = row.quoteAt;
    if (selected.length === MAX_SAMPLES) break;
  }
  return selected;
}

function wilsonLowerBound(correct, calls) {
  const precision = correct / calls;
  const zSquared = CONFIDENCE_Z ** 2;
  const center = precision + zSquared / (2 * calls);
  const margin = CONFIDENCE_Z * Math.sqrt((precision * (1 - precision) + zSquared / (4 * calls)) / calls);
  return (center - margin) / (1 + zSquared / calls);
}

function scoreDirection(rows, direction, qualifiesMae) {
  const calls = rows.filter(row => row.candidate === direction);
  const correct = calls.filter(row => row.actualSignal === direction).length;
  const precision = calls.length ? correct / calls.length : null;
  const lowerPrecision = calls.length ? wilsonLowerBound(correct, calls.length) : null;
  return {
    calls: calls.length, correct, precision, lowerPrecision,
    qualified: qualifiesMae && calls.length >= MIN_DIRECTION_CALLS && precision >= MIN_PRECISION && lowerPrecision > 0.5,
  };
}

function scoreHorizon(rows) {
  const selected = separateWindows(rows);
  const samples = selected.length;
  const forecastMaePct = samples ? selected.reduce((sum, row) => sum + row.forecastErrorPct, 0) / samples : null;
  const flatMaePct = samples ? selected.reduce((sum, row) => sum + row.flatErrorPct, 0) / samples : null;
  const improvementPct = flatMaePct > 0 ? (1 - forecastMaePct / flatMaePct) * 100 : null;
  const qualifiesMae = samples >= MIN_SAMPLES && improvementPct !== null && improvementPct >= MIN_MAE_IMPROVEMENT;
  const long = scoreDirection(selected, 'LONG', qualifiesMae);
  const short = scoreDirection(selected, 'SHORT', qualifiesMae);
  const comparableDirections = selected.filter(row => row.forecastMovePct !== 0 && row.actualMovePct !== 0);
  const correctDirections = comparableDirections.filter(row => Math.sign(row.forecastMovePct) === Math.sign(row.actualMovePct));
  const ranged = selected.filter(row => row.insideRange !== null);
  return {
    samples,
    rangeSamples: ranged.length,
    rangeCoverage: ranged.length ? ranged.filter(row => row.insideRange).length / ranged.length : null,
    forecastMaePct,
    flatMaePct,
    improvementPct,
    beatsFlat: samples > 0 && forecastMaePct < flatMaePct,
    wins: selected.filter(row => row.beatsFlat).length,
    directionSamples: comparableDirections.length,
    directionAccuracy: comparableDirections.length ? correctDirections.length / comparableDirections.length : null,
    largeMoveSamples: selected.filter(row => row.actualSignal !== 'NO SIGNAL').length,
    lastSettledAt: samples ? Math.max(...selected.map(row => row.settledAt)) : null,
    long,
    short,
    qualifiedDirections: DIRECTIONS.filter((_, index) => [long, short][index].qualified),
  };
}

export function evaluateGhostOutcomes(settled, { source, version, now = Math.floor(Date.now() / 1000) } = {}) {
  const byHorizon = Object.fromEntries(HORIZONS.map(horizon => [horizon, []]));
  if (Array.isArray(settled) && typeof source === 'string' && source && typeof version === 'string' && version && Number.isFinite(now)) {
    for (const row of settled) {
      if (row?.venue !== source || row.prediction?.modelVersion !== version || !Object.hasOwn(byHorizon, row.horizon)) continue;
      const outcome = verifiedOutcome(row, now);
      if (outcome) byHorizon[row.horizon].push(outcome);
    }
  }
  return Object.fromEntries(HORIZONS.map(horizon => [horizon, scoreHorizon(byHorizon[horizon])]));
}

export function applyLiveGhostGate(forecast, scores) {
  return Object.fromEntries(Object.entries(forecast).map(([horizon, estimate]) => {
    if (!DIRECTIONS.includes(estimate.signal)) return [horizon, estimate];
    const score = scores?.[horizon];
    if (score?.qualifiedDirections?.includes(estimate.signal)) return [horizon, estimate];
    const reason = (score?.samples ?? 0) < MIN_SAMPLES
      ? 'Waiting for more settled live forecasts to check this signal.'
      : 'The live forecast has not shown enough accuracy in this direction.';
    return [horizon, { ...estimate, signal: 'NO SIGNAL', reason }];
  }));
}
