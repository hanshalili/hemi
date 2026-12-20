import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNextHourForecaster } from '../lib/next-hour.mjs';

const BAR = 300;
const FIRST_TIME = 1_800_000_000;

function marketWithHistory(steps, fiveMinuteLogReturn = 0) {
  const candles = Array.from({ length: steps + 1 }, (_, index) => ({
    time: FIRST_TIME + BAR * index,
    close: 45_000 * Math.exp(fiveMinuteLogReturn * index),
    volume: 10 + index % 4,
  }));
  const quoteAt = candles.at(-1).time + 10;
  return { source: 'coinbase', mode: 'live', candles, quoteAt };
}

test('the next-hour estimate ignores the current and future candles and rejects an unconfirmed close', () => {
  const original = marketWithHistory(1_500, 0.001);
  const now = original.quoteAt;
  const completed = original.candles.slice(0, -1);
  const current = original.candles.at(-1);
  const forecast = createNextHourForecaster();
  const expected = forecast(original, now);
  const observed = forecast({
    ...original,
    candles: [...completed, { ...current, close: current.close * 2, volume: 1_000_000 },
      { time: current.time + BAR, close: 9_999_999, volume: 9999 }],
  }, now);
  assert.equal(expected.startTime, current.time);
  assert.deepEqual(observed, expected);
  assert.ok(expected.momentum.returnPct > 0);
  assert.ok(expected.momentum.replay.maePct < expected.momentum.replay.baselineMaePct);
  assert.ok(expected.volatility.replay.samples > 0);
  assert.ok(Math.abs(expected.volatility.baselinePct - 100 * Math.sqrt(12) * 0.001) < 1e-10);
  assert.equal(forecast({ ...original, candles: completed }, now), null);
  assert.equal(forecast(original, now + 46), null);
});

test('constant and short histories give valid conservative estimates', () => {
  const forecast = createNextHourForecaster();
  const constant = marketWithHistory(1_500);
  const estimate = forecast(constant, constant.quoteAt);
  assert.equal(estimate.momentum.returnPct, 0);
  assert.equal(estimate.momentum.direction, 'mixed');
  assert.equal(estimate.volatility.pct, 0);
  assert.equal(estimate.volatility.lowerPct, 0);
  assert.equal(estimate.volatility.upperPct, 0);
  const sparse = marketWithHistory(52, 0.001);
  const fallback = forecast(sparse, sparse.quoteAt);
  assert.equal(fallback.momentum.method, 'flat');
  assert.equal(fallback.momentum.lowerPct, null);
  assert.equal(fallback.volatility.method, 'last-hour');
  assert.equal(fallback.volatility.replay.samples, 0);
});
