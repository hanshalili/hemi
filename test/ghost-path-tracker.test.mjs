import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createGhostPathTracker } from '../lib/ghost-path-tracker.mjs';

const ORIGIN = 1_800_000_000;
const START_PRICE = 1000;
const BAR = 300;
const closes = [1001, 1002, 1003, 1002, 1001, 1000, 1002, 1005, 1006, 1005, 1004, 1003];

const candle = (time, close = START_PRICE) => ({ time, open: close, high: close, low: close, close, volume: 1 });
const history = Array.from({ length: 240 }, (_, index) => candle(ORIGIN - (240 - index) * BAR));
const marketAt = (quoteAt, candles, price = START_PRICE, source = 'coinbase') => ({
  source, mode: 'live', quoteAt, price, candles,
});

function estimates(startTime, price, path = closes) {
  return Object.fromEntries(Object.entries({ '1h': 12, '2h': 24, '4h': 48, '8h': 96 }).map(([horizon, steps]) => {
    const points = [{ time: startTime, price, low: price, high: price }];
    for (let index = 0; index < steps; index++) {
      const projected = path[index % path.length];
      points.push({ time: startTime + (index + 1) * BAR, price: projected, low: projected - 1, high: projected + 1 });
    }
    return [horizon, { points, modelVersion: 'fixture', target: points.at(-1).price, signal: 'NO SIGNAL' }];
  }));
}

async function tempFile(context) {
  const directory = await mkdtemp(join(tmpdir(), 'hemi-ghost-path-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'paths.json');
}

test('pins the whole Ghost path, compares matching closes, and rolls just the completed horizon after restart', async context => {
  const file = await tempFile(context);
  const tracker = createGhostPathTracker(file);
  const initial = marketAt(ORIGIN + 10, [...history, candle(ORIGIN, 1008)]);
  const forecast = estimates(ORIGIN, START_PRICE);
  await tracker.update({ market: initial, forecast, now: initial.quoteAt });
  const pinned = tracker.snapshot(initial, initial.quoteAt);
  assert.deepEqual(Object.keys(pinned), ['1h', '2h', '4h', '8h']);
  assert.deepEqual(pinned['1h'].active.forecast.points, forecast['1h'].points);
  assert.equal(pinned['1h'].active.history.at(-1).time, ORIGIN - BAR);
  assert.equal(pinned['1h'].active.score.samples, 0);

  const quote = marketAt(ORIGIN + 28, initial.candles, 1009);
  assert.deepEqual(tracker.snapshot(quote, quote.quoteAt)['1h'].active.live, { time: quote.quoteAt, price: 1009 });

  const first = candle(ORIGIN, closes[0]);
  const stillPartial = marketAt(ORIGIN + BAR + 5, [...history, first]);
  await tracker.update({ market: stillPartial, forecast: {}, now: stillPartial.quoteAt });
  assert.equal(tracker.snapshot(stillPartial, stillPartial.quoteAt)['1h'].active.score.samples, 0);

  const settledMarket = marketAt(ORIGIN + BAR + 5, [...history, first, candle(ORIGIN + BAR)]);
  await tracker.update({ market: settledMarket, forecast: estimates(ORIGIN + BAR, START_PRICE), now: settledMarket.quoteAt });
  const firstActual = tracker.snapshot(settledMarket, settledMarket.quoteAt)['1h'].active;
  assert.deepEqual(firstActual.actual, [{ time: ORIGIN + BAR, price: closes[0] }]);
  assert.equal(firstActual.score.ghostMae, 0);
  assert.equal(firstActual.score.flatMae, 1);

  const restarted = createGhostPathTracker(file);
  const endTime = ORIGIN + 12 * BAR;
  const revisedBars = [candle(ORIGIN, 6000), ...closes.slice(1).map((close, index) => candle(ORIGIN + (index + 1) * BAR, close))];
  const newMarket = marketAt(endTime + 11, [...history, ...revisedBars, candle(endTime)], closes.at(-1));
  await restarted.update({ market: newMarket, forecast: estimates(endTime, newMarket.price), now: newMarket.quoteAt });
  const updated = restarted.snapshot(newMarket, newMarket.quoteAt);
  const { latest, active } = updated['1h'];
  assert.equal(latest.completed, true);
  assert.equal(latest.status, 'completed');
  assert.equal(latest.actual[0].price, closes[0]);
  assert.equal(latest.actual.at(-1).time, endTime);
  assert.equal(latest.score.samples, 12);
  assert.equal(latest.score.winner, 'ghost');
  assert.equal(latest.score.turnWindows, 3);
  assert.equal(latest.score.turnsPredicted, 3);
  assert.equal(latest.score.turnsObserved, 3);
  assert.equal(latest.score.turnsMatched, 3);
  assert.deepEqual(latest.score.endpoint, { ghostError: 0, flatError: 3, winner: 'ghost' });
  assert.equal(active.startTime, endTime);
  assert.equal(active.score.samples, 0);
  assert.equal(updated['8h'].active.id, pinned['8h'].active.id);
});

test('uses only same-venue closes and retains incomplete paths without delaying the next window', async context => {
  const tracker = createGhostPathTracker(await tempFile(context));
  const initial = marketAt(ORIGIN + 10, history);
  const inactive = marketAt(ORIGIN + BAR + 10, [...history, candle(ORIGIN, 950), candle(ORIGIN + BAR)], 1000, 'kraken');
  await tracker.update({ market: initial, forecast: estimates(ORIGIN, START_PRICE), now: initial.quoteAt });
  await tracker.update({ market: inactive, forecast: {}, now: inactive.quoteAt });
  assert.equal(tracker.snapshot(initial, inactive.quoteAt)['1h'].active.score.samples, 0);
  assert.equal(tracker.snapshot(initial, inactive.quoteAt)['1h'].active.live, null);

  const endTime = ORIGIN + 12 * BAR;
  const restart = endTime + 15 * 60;
  const newMarket = marketAt(restart, [...history, candle(restart)]);
  const archives = { coinbase: [candle(ORIGIN + 11 * BAR, 999), candle(restart, 1010)] };
  await tracker.update({ market: newMarket, archives, now: restart, forecast: estimates(restart, START_PRICE) });
  const { latest, active } = tracker.snapshot(newMarket, restart)['1h'];
  assert.equal(latest.status, 'incomplete');
  assert.deepEqual(latest.actual, [{ time: endTime, price: 999 }]);
  assert.equal(latest.score.samples, 1);
  assert.equal(latest.score.turnWindows, 0);
  assert.equal(latest.score.turnsPredicted, 0);
  assert.equal(latest.score.turnsObserved, 0);
  assert.deepEqual(latest.score.endpoint, { ghostError: 4, flatError: 1, winner: 'flat' });
  assert.equal(active.startTime, restart);
});

test('scores the frozen 15m momentum and contiguous hourly volatility against their own baselines', async context => {
  const tracker = createGhostPathTracker(await tempFile(context));
  const initial = marketAt(ORIGIN + 10, [...history, candle(ORIGIN)]);
  const forecast = estimates(ORIGIN, START_PRICE);
  forecast['1h'].nextHour = {
    startTime: ORIGIN, source: 'coinbase',
    momentum: { returnPct: 0.25, baselinePct: 0 },
    volatility: { pct: 0.4, baselinePct: 0.6 },
  };
  await tracker.update({ market: initial, forecast, now: initial.quoteAt });
  assert.deepEqual(tracker.snapshot(initial, initial.quoteAt)['1h'].active.score.nextHour, {
    momentum: null, volatility: null,
  });

  const updates = closes.map((close, index) => candle(ORIGIN + index * BAR, close));
  const fifteenMinutes = ORIGIN + 3 * BAR;
  const early = marketAt(fifteenMinutes, [...history, ...updates.slice(0, 4)]);
  forecast['1h'].nextHour.momentum.returnPct = -3;
  await tracker.update({ market: early, forecast, now: early.quoteAt });
  const partial = tracker.snapshot(early, early.quoteAt)['1h'].active.score.nextHour;
  assert.equal(partial.momentum.actualPct.toFixed(4), '0.3000');
  assert.equal(partial.momentum.errorPct.toFixed(4), '0.0500');
  assert.equal(partial.momentum.baselineErrorPct.toFixed(4), '0.3000');
  assert.equal(partial.volatility, null);

  const endTime = ORIGIN + 12 * BAR;
  const endWithGap = marketAt(endTime, [...history, ...updates.filter((_, index) => index !== 6), candle(endTime)]);
  await tracker.update({ market: endWithGap, now: endWithGap.quoteAt });
  assert.deepEqual(tracker.snapshot(endWithGap, endTime)['1h'].active.score.nextHour, partial);

  const full = marketAt(endTime + 5, [...history, ...updates, candle(endTime)]);
  await tracker.update({ market: full, now: full.quoteAt });
  const result = tracker.snapshot(full, full.quoteAt)['1h'].latest.score.nextHour;
  assert.deepEqual(result.momentum, partial.momentum);
  assert.equal(result.volatility.actualPct.toFixed(6), '0.478264');
  assert.equal(result.volatility.errorPct.toFixed(6), '0.078264');
  assert.equal(result.volatility.baselineErrorPct.toFixed(6), '0.121736');
});
