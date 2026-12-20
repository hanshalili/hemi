import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createForecaster } from '../lib/forecast.mjs';

const start = 1_800_000_000;
const interval = 300;

function momentumHistory() {
  let close = 45_000;
  return Array.from({ length: 18 * 48 + 36 }, (_, index) => {
    const phase = index % 48;
    const direction = Math.floor(index / 48) % 2 === 0 ? 1 : -1;
    let change = ((phase % 7) - 3) * 0.00035;
    let volume = 35;
    // Both setups have the same price swings and total volume. Only the
    // allocation of volume between the rising and falling bars differs.
    if (phase >= 32 && phase < 36) {
      const swing = phase % 2 === 0 ? 1 : -1;
      change = swing * 0.0018;
      volume = swing === direction ? 100 : 1;
    } else if (phase >= 36) {
      change = direction * 0.0012 * (phase % 3 === 0 ? -0.8 : 1.4);
    }
    const open = close;
    close *= Math.exp(change);
    return {
      time: start + index * interval,
      open, close, high: Math.max(open, close) * 1.00025, low: Math.min(open, close) * 0.99975, volume,
    };
  });
}

test('the Ghost responds to which completed price swings carry volume and ignores unfinished volume', () => {
  const candles = momentumHistory();
  const now = candles.at(-1).time + interval;
  const price = candles.at(-1).close;
  const openingBar = { time: now, open: price, close: price, high: price, low: price, volume: 0 };
  const input = { candles: [...candles, openingBar], now, price, mode: 'live' };
  const reversedVolume = candles.map((candle, index) => index < candles.length - 4 ? candle : {
    ...candle, volume: 101 - candle.volume,
  });
  const predict = createForecaster();
  const up = predict(input);
  const down = predict({ ...input, candles: [...reversedVolume, openingBar] });
  const upPath = up.forecast['1h'];
  const downPath = down.forecast['1h'];

  assert.ok(upPath.momentumWeight > 0 && downPath.momentumWeight > 0);
  assert.ok(upPath.points[6].price > price);
  assert.ok(downPath.points[6].price < price);

  const unfinished = { ...openingBar, volume: 100_000 };
  const future = { ...unfinished, time: now + interval };
  const unseenVolume = createForecaster()({ ...input, candles: [...candles, unfinished, future] });
  assert.deepEqual(unseenVolume, up);
});
