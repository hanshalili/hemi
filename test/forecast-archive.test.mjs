import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createForecaster } from '../lib/forecast.mjs';
import { combineMarketHistory, createMarketFeed } from '../lib/market.mjs';
import { createShortForecaster } from '../lib/short-forecast.mjs';

const start = 1_800_000_000;
const barsOf = (period, length, closeAt) => Array.from({ length }, (_, index) => {
  const close = closeAt(index);
  return { time: start + index * period, open: close, high: close + 1, low: close - 1, close, volume: 10 + index % 9 };
});

test('a genuinely unchanged price history keeps the Ghost flat and excludes unfinished candles', () => {
  const candles = barsOf(300, 2_900, () => 45_000);
  const now = candles.at(-1).time + 30;
  const input = { candles, now, price: 45_030, mode: 'live', source: 'coinbase' };
  const result = createForecaster()(input);
  assert.equal(result.model.historyBars, 2_899);
  for (const horizon of ['1h', '2h', '4h', '8h']) {
    const forecast = result.forecast[horizon];
    const calibration = result.model.calibration[horizon];
    assert.ok(calibration.samples >= 12);
    assert.equal(calibration.baselineMeanAbsoluteErrorPct, 0);
    assert.equal(calibration.qualified, false);
    assert.equal(forecast.signal, 'NO SIGNAL');
    assert.ok(forecast.points.every(({ price }) => price === input.price));
    assert.ok(forecast.low < forecast.target && forecast.high > forecast.target);
  }
  const amended = [...candles.slice(0, -1), { ...candles.at(-1), close: 900_000 }];
  assert.deepEqual(createForecaster()({ ...input, candles: amended }), result);
});

test('live Ghost follows the quote bucket without learning from an unconfirmed or later close', () => {
  const history = barsOf(300, 650, index => 45_000 + Math.sin(index / 13) * 130);
  const close = history.at(-1);
  const partial = { ...close, close: close.close + 10 };
  const raw = [...history.slice(0, -1), partial];
  const rollover = close.time + 300;
  const source = 'coinbase';
  const input = { mode: 'live', source, price: 45_025, now: rollover + 4, liveQuoteAt: rollover + 2 };
  const cached = combineMarketHistory(raw, [], rollover - 1);
  const merged = combineMarketHistory(raw, cached.archived, input.now, cached);
  assert.equal(cached.bars.length, history.length);
  assert.equal(merged.bars.length, history.length - 1);
  assert.equal(merged.bars.at(-1), history.at(-2));
  const predict = createForecaster();
  const unconfirmed = predict({ ...input, candles: merged.bars });
  assert.equal(unconfirmed.forecast['1h'].points[0].time, rollover);
  assert.equal(unconfirmed.forecast['1h'].points[0].price, input.price);
  assert.equal(unconfirmed.model.historyBars, history.length - 1);

  const restored = combineMarketHistory(raw, [close], input.now);
  assert.equal(restored.bars.at(-1), close);
  assert.equal(predict({ ...input, candles: restored.bars }).model.historyBars, history.length);

  const marker = { ...close, time: rollover };
  const exchangeRefreshed = combineMarketHistory([...history, marker], [], input.now);
  const lastQuote = { ...input, liveQuoteAt: rollover - 1 };
  const previousEstimate = predict({ ...lastQuote, now: rollover - 1, candles: raw });
  const sameQuote = predict({ ...lastQuote, candles: exchangeRefreshed.bars });
  assert.deepEqual(sameQuote, previousEstimate);
  assert.equal(sameQuote.forecast['1h'].points[0].time, close.time);
});

test('unavailable live venues never produce demo prices during normal startup', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => { throw new Error('Venue unavailable'); });
  const feed = createMarketFeed({ includeMinutes: false });
  const market = feed.get();
  assert.equal(market.mode, 'offline');
  assert.equal(market.price, null);
  assert.equal(market.quoteAt, null);
  assert.deepEqual(market.candles, []);
  assert.deepEqual(createForecaster()(market), { forecast: {}, model: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(feed.get().mode, 'offline');
  assert.equal(createMarketFeed({ demo: true }).get().mode, 'demo');
});

test('historical matches produce a bounded tentative path without qualifying for a directional signal', () => {
  let state = 42;
  let close = 45_000;
  const candles = barsOf(300, 2_800, () => {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    close *= Math.exp((state / 2 ** 32 - 0.5) * 0.004);
    return close;
  });
  const now = candles.at(-1).time + 300;
  const { forecast, model } = createForecaster()({ candles, now, price: close, mode: 'live' });
  for (const [horizon, steps] of [['1h', 12], ['2h', 24], ['4h', 48], ['8h', 96]]) {
    const estimate = forecast[horizon];
    assert.ok(estimate.matches >= 6);
    assert.equal(estimate.pathMode, 'limited');
    assert.equal(estimate.replayQualified, false);
    assert.equal(model.calibration[horizon].qualified, false);
    assert.equal(estimate.signal, 'NO SIGNAL');
    assert.equal(estimate.points[0].price, close);
    assert.equal(estimate.points.length, steps + 1);
    assert.equal(estimate.points.at(-1).time - estimate.points[0].time, steps * 300);
    assert.ok(estimate.points.some(point => point.price !== close));
    assert.ok(estimate.points.every(point => point.low <= point.price && point.price <= point.high));
  }
});

test('insufficient pattern history keeps a flat center and a volatility range', () => {
  const candles = barsOf(300, 18, index => 45_000 + index * 10);
  const now = candles.at(-1).time + 300;
  const price = candles.at(-1).close;
  const { forecast } = createForecaster()({ candles, now, price, mode: 'live' });
  for (const estimate of Object.values(forecast)) {
    assert.equal(estimate.pathMode, 'flat');
    assert.equal(estimate.signal, 'NO SIGNAL');
    assert.ok(estimate.points.every(point => point.price === price));
    assert.ok(estimate.low < price && estimate.high > price);
  }
});

test('causal replay cache agrees with a cold forecast and retains older one-minute charts', () => {
  const minuteCandles = barsOf(60, 1_260, index => 45_000 + 200 * Math.sin(index / 15));
  const getForecast = createShortForecaster();
  const inputAt = size => {
    const candles = minuteCandles.slice(0, size);
    const now = candles.at(-1).time + 67;
    return { minuteCandles: candles, price: candles.at(-1).close, quoteAt: now, now, mode: 'live', source: 'coinbase' };
  };
  getForecast(inputAt(1_200));
  const final = inputAt(1_260);
  const cached = getForecast(final);
  assert.equal(cached.historyBars, 1_260);
  assert.deepEqual(cached, createShortForecaster()(final));
});
