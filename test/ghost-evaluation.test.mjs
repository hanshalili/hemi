import test from 'node:test';
import assert from 'node:assert/strict';
import { RANGE_MODEL_VERSION } from '../lib/range-model.mjs';
import { applyLiveGhostGate, compareGhostPrices, evaluateGhostOutcomes } from '../lib/ghost-evaluation.mjs';

const version = 'ghost-fixture';
const source = 'coinbase';
const start = Date.parse('2026-12-10T00:00:00Z') / 1000;
const now = start + 7 * 86_400;
const options = { source, version, now };

function settledRow(quoteAt, {
  venue = source, modelVersion = version, actual = 104, forecast = 103, signal = 'LONG',
  thresholdPct = 2, horizon = '1h', hours = 1, label, outcomeTime,
} = {}) {
  const targetTime = Math.floor(quoteAt / 300) * 300 + hours * 3600;
  return {
    id: label ?? `${venue}:${horizon}:${quoteAt}`, horizon, venue, targetTime, observedAt: quoteAt + 1,
    features: { price: 100, quoteAt },
    prediction: { target: forecast, modelVersion, candidateSignal: signal, thresholdPct },
    outcome: { close: actual, settledAt: outcomeTime ?? targetTime + 305 },
  };
}

test('one settled outcome can beat flat without earning a trade signal', () => {
  const expected = compareGhostPrices({ price: 100, forecast: 103, actual: 104 });
  assert.equal(expected.forecastErrorPct, 1);
  assert.equal(expected.flatErrorPct, 4);
  assert.equal(expected.beatsFlat, true);
  assert.equal(compareGhostPrices({ price: 0, forecast: 103, actual: 104 }), null);
  assert.equal(compareGhostPrices({ price: 100, forecast: 100, actual: 104 }).beatsFlat, false);

  const selected = evaluateGhostOutcomes([
    settledRow(start),
    settledRow(start + 7200, { venue: 'kraken' }),
    settledRow(start + 10_800, { modelVersion: 'retired' }),
    settledRow(start + 14_400, { outcomeTime: now + 1 }),
    settledRow(start - 31 * 86_400),
  ], options);
  assert.deepEqual(Object.keys(selected), ['1h', '2h', '4h', '8h']);
  assert.equal(selected['1h'].samples, 1);
  assert.equal(selected['1h'].forecastMaePct, 1);
  assert.equal(selected['1h'].flatMaePct, 4);
  assert.equal(selected['1h'].improvementPct, 75);
  assert.equal(selected['1h'].long.correct, 1);
  assert.equal(selected['1h'].largeMoveSamples, 1);
  assert.deepEqual(selected['1h'].qualifiedDirections, []);
  assert.equal(selected['2h'].forecastMaePct, null);
});

test('live range coverage counts only closes scored against the current range model', () => {
  const withRange = (offset, low, high, version = RANGE_MODEL_VERSION) => {
    const row = settledRow(start + offset * 7200);
    return { ...row, prediction: { ...row.prediction, range: { low, high, version } } };
  };
  const score = evaluateGhostOutcomes([
    withRange(0, 96, 104), withRange(1, 98, 102), withRange(2, 95, 105, 'retired'), settledRow(start + 3 * 7200),
  ], options)['1h'];
  assert.equal(score.samples, 4);
  assert.equal(score.rangeSamples, 2);
  assert.equal(score.rangeCoverage, 0.5);
  assert.equal(evaluateGhostOutcomes([settledRow(start)], options)['1h'].rangeCoverage, null);
});

test('repeated and overlapping evaluation windows cannot increase sample count', () => {
  const early = settledRow(start);
  const middle = settledRow(start + 3600);
  const recent = settledRow(start + 7200);
  const score = evaluateGhostOutcomes([early, middle, recent, recent], options)['1h'];
  assert.equal(score.samples, 2);
  assert.equal(score.lastSettledAt, recent.outcome.settledAt);
  assert.equal(score.long.calls, 2);
});

test('live qualification requires a paired MAE advantage and accurate large moves in the claimed direction', () => {
  const rows = Array.from({ length: 24 }, (_, index) => settledRow(start + index * 3900,
    index < 16 ? { actual: 105, forecast: 104.75, signal: 'LONG' } : { actual: 99.5, forecast: 98, signal: 'SHORT' }));
  const scores = evaluateGhostOutcomes(rows, options);
  const long = scores['1h'].long;
  const short = scores['1h'].short;
  assert.equal(scores['1h'].samples, 24);
  assert.equal(scores['1h'].directionAccuracy, 1);
  assert.equal(scores['1h'].largeMoveSamples, 16);
  assert.equal(long.precision, 1);
  assert.ok(long.lowerPrecision > 0.5);
  assert.equal(short.precision, 0);
  assert.deepEqual(scores['1h'].qualifiedDirections, ['LONG']);

  const noSignal = { signal: 'NO SIGNAL', points: [{ time: start, price: 100 }] };
  const longEstimate = { ...noSignal, signal: 'LONG' };
  const shortEstimate = { ...noSignal, signal: 'SHORT' };
  assert.strictEqual(applyLiveGhostGate({ '1h': noSignal }, scores)['1h'], noSignal);
  assert.strictEqual(applyLiveGhostGate({ '1h': longEstimate }, scores)['1h'], longEstimate);
  const blocked = applyLiveGhostGate({ '1h': shortEstimate }, scores)['1h'];
  assert.equal(blocked.signal, 'NO SIGNAL');
  assert.strictEqual(blocked.points, shortEstimate.points);
  assert.deepEqual(evaluateGhostOutcomes(rows.slice(0, -1), options)['1h'].qualifiedDirections, []);
});
