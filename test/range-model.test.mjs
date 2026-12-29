import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { addLikelyRanges, createVolatilityModel, RANGE_MODEL_VERSION } from '../lib/range-model.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/range-model.json', import.meta.url), 'utf8'));
const bars = fixture.bars.map(([high, low, close], index) => ({ time: fixture.start + index * 300, high, low, close }));
const startTime = bars.at(-1).time + 300;
const HOURS = { '1h': 12, '2h': 24, '4h': 48, '8h': 96 };
const flatForecast = price => Object.fromEntries(Object.entries(HOURS).map(([horizon, steps]) => [horizon, {
  target: price, points: Array.from({ length: steps + 1 }, (_, index) => ({ time: startTime + index * 300, price })),
}]));

test('the dashboard reproduces the volatility that the training script calculated', () => {
  const volatilityAfter = createVolatilityModel(bars);
  for (const [horizon, expected] of Object.entries(fixture.volatility)) {
    assert.ok(Math.abs(volatilityAfter(bars.length - 1, horizon) / expected - 1) < 1e-9, horizon);
  }
});

test('likely ranges surround the price, widen with time, and ignore unfinished and later candles', () => {
  const price = bars.at(-1).close;
  const forecast = flatForecast(price);
  const ranged = addLikelyRanges(forecast, bars);
  let previous = 0;
  for (const horizon of Object.keys(HOURS)) {
    const { range, points } = ranged[horizon];
    assert.equal(points, forecast[horizon].points);
    assert.equal(range.version, RANGE_MODEL_VERSION);
    assert.equal(range.points.length, points.length);
    assert.equal(range.points[0].low, price);
    assert.ok(range.points.every((point, index) => index === 0 ||
      (point.low < range.points[index - 1].low && point.high > range.points[index - 1].high)));
    assert.ok(range.movePct > previous);
    previous = range.movePct;
  }
  const later = [0, 1].map(offset => ({ time: startTime + offset * 300, high: price * 3, low: price / 3, close: price * 2 }));
  assert.deepEqual(addLikelyRanges(forecast, [...bars, ...later]), ranged);
});

test('no range is shown without a full week of history or a fresh closed candle', () => {
  const forecast = flatForecast(bars.at(-1).close);
  for (const history of [bars.slice(-720), bars.slice(0, -1), bars.toSpliced(-10, 1), []]) {
    assert.ok(Object.values(addLikelyRanges(forecast, history)).every(estimate => estimate.range === undefined));
  }
  assert.deepEqual(addLikelyRanges({}, bars), {});
});

test('older candles from another exchange complete a short history without replacing recent prices', () => {
  const forecast = flatForecast(bars.at(-1).close);
  const recent = bars.slice(-720);
  const other = bars.slice(0, -100).map(bar => bar.time < recent[0].time ? bar : { ...bar, close: 1 });
  assert.deepEqual(addLikelyRanges(forecast, recent, other), addLikelyRanges(forecast, bars));
  assert.ok(Object.values(addLikelyRanges(forecast, [], bars)).every(estimate => estimate.range === undefined));
});
