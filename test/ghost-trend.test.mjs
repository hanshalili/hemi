import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createForecaster, GHOST_MODEL_VERSION } from '../lib/forecast.mjs';

const start = 1_800_000_000;
const spot = 45_000;
const barLength = 300;

function bar(time, open, close, volume) {
  return { time, open, close, high: Math.max(open, close) * 1.0007, low: Math.min(open, close) * 0.9993, volume };
}

function charts(length) {
  let close = spot;
  let seed = 42;
  let change = 0.0001;
  return Array.from({ length }, (_, index) => {
    seed = (Math.imul(1_664_525, seed) + 1_013_904_223) >>> 0;
    change = 0.68 * change + 0.0012 * (seed / 2 ** 32 - 0.5);
    const open = close;
    close *= Math.exp(change);
    return bar(start + index * barLength, open, close, 20 + index % 7);
  });
}

function withRecentTrend(candles, change) {
  const recentStart = candles.length - 6;
  let close = candles[recentStart - 1].close;
  return candles.map((candle, index) => {
    if (index < recentStart) return candle;
    const open = close;
    close *= Math.exp(change);
    return bar(candle.time, open, close, candle.volume);
  });
}

test('a damped Ghost path responds to a rising or falling completed trend at the same spot price', () => {
  const history = charts(1_200);
  const now = history.at(-1).time + barLength;
  const forecast = createForecaster();
  const rising = forecast({ candles: withRecentTrend(history, 0.0018), now, price: spot, mode: 'demo' });
  const falling = forecast({ candles: withRecentTrend(history, -0.0018), now, price: spot, mode: 'demo' });
  assert.equal(rising.model.version, GHOST_MODEL_VERSION);
  assert.equal(falling.model.version, GHOST_MODEL_VERSION);
  for (const result of [rising, falling]) {
    const hour = result.forecast['1h'];
    const calibration = result.model.calibration['1h'];
    assert.ok(calibration.trendWeight > 0);
    assert.equal(hour.method, calibration.method);
    assert.equal(hour.points[0].price, spot);
    assert.equal(hour.modelVersion, GHOST_MODEL_VERSION);
    assert.ok(hour.points.every(point => point.low <= point.price && point.price <= point.high));
    assert.equal(hour.signal, 'NO SIGNAL');
    assert.ok(Number.isFinite(calibration.patternMeanAbsoluteErrorPct));
  }
  assert.ok(rising.forecast['1h'].points[3].price > spot);
  assert.ok(falling.forecast['1h'].points[3].price < spot);
});

test('hourly replay is unchanged by later prices and agrees with a cold run after appending charts', () => {
  const history = charts(2_640);
  const now = history.at(-1).time + barLength;
  const input = { candles: [...history, bar(now, spot, spot, 10)], now, price: spot, mode: 'live', source: 'coinbase' };
  const cached = createForecaster();
  const previous = history.slice(0, 2_512);
  cached({ ...input, candles: previous, now: previous.at(-1).time + barLength });
  const expected = createForecaster()(input);
  assert.deepEqual(cached(input), expected);

  const impossibleFuture = [bar(now, spot, 20_000_000, 100_000), bar(now + barLength, spot, 20_000_000, 100_000)];
  const futureInput = { ...input, candles: [...history, ...impossibleFuture] };
  assert.deepEqual(createForecaster()(futureInput), expected);
});
