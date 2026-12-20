import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShortForecaster } from '../lib/short-forecast.mjs';
import { aggregateCandles } from '../public/chart-candles.js';

const start = 1_800_000_000;
const bar = (time, close, volume = 3) => ({ time, open: close - 1, close, high: close + 2, low: close - 3, volume });

test('candle intervals keep exact OHLCV and allow only contiguous partial current buckets', () => {
  const candles = [bar(start, 50), bar(start + 300, 52), bar(start + 600, 49), bar(start + 900, 55)];
  const quoteAt = start + 970;
  assert.deepEqual(aggregateCandles(candles, 300, quoteAt), candles.map(candle => (
    { ...candle, closeTime: Math.min(candle.time + 300, quoteAt) }
  )));
  assert.deepEqual(aggregateCandles(candles, 900, quoteAt), [
    { time: start, open: 49, high: 54, low: 46, close: 49, volume: 9, closeTime: start + 900 },
    { ...bar(start + 900, 55), closeTime: quoteAt },
  ]);
  assert.deepEqual(aggregateCandles(candles, 1800, quoteAt), [
    { time: start, open: 49, high: 57, low: 46, close: 55, volume: 12, closeTime: quoteAt },
  ]);
  assert.deepEqual(aggregateCandles(candles.filter((_, i) => i !== 1), 900, quoteAt), [
    { ...bar(start + 900, 55), closeTime: quoteAt },
  ]);
  assert.deepEqual(aggregateCandles(candles, 1800, quoteAt, 58), [
    { time: start, open: 49, high: 58, low: 46, close: 58, volume: 12, closeTime: quoteAt },
  ]);
  assert.deepEqual(aggregateCandles(candles.slice(0, 3), 1800, quoteAt, 58), [
    { time: start, open: 49, high: 54, low: 46, close: 49, volume: 9, closeTime: start + 900 },
  ]);
});

test('short windows anchor on the actual quote and exclude unfinished and future candles', () => {
  const now = start + 700 * 60 + 21;
  const base = Array.from({ length: 701 }, (_, index) => bar(start + index * 60, 44000 + index));
  const input = { minuteCandles: base, now, quoteAt: now, price: 44700.5, mode: 'live', source: 'fixture' };
  const get = createShortForecaster();
  const result = get(input);
  for (const [horizon, minutes] of Object.entries({ '5m': 5, '15m': 15, '30m': 30 })) {
    const estimate = result.forecast[horizon];
    assert.equal(estimate.points.length, minutes + 1);
    assert.equal(estimate.points[0].time, now);
    assert.equal(estimate.points[0].price, input.price);
    assert.equal(estimate.points.at(-1).time, now + minutes * 60);
    assert.ok(estimate.points.every(point => point.low <= point.price && point.price <= point.high));
    assert.equal(estimate.signal, 'NO SIGNAL');
  }
  const contaminated = [...base.slice(0, -1), bar(base.at(-1).time, 999999), bar(base.at(-1).time + 60, 100)];
  assert.deepEqual(get({ ...input, minuteCandles: contaminated }), result);
  assert.ok(Object.values(get({ ...input, mode: 'stale' }).forecast).every(row => row.signal === 'NO SIGNAL'));
});
