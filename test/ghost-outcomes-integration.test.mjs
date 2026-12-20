import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createOutcomeTracker } from '../lib/outcomes.mjs';

const origin = 1_800_000_000;
const targetTime = origin + 3600;
const bar = (time, close = 45000) => ({ time, open: close - 1, high: close + 2, low: close - 2, close, volume: 20 });
const market = {
  mode: 'live', source: 'coinbase', price: 45000, quoteAt: origin + 10,
  candles: Array.from({ length: 25 }, (_, index) => bar(origin - (24 - index) * 300)),
};
const estimate = {
  points: [{ time: origin, price: 45000 }, { time: targetTime, price: 45540 }],
  movePct: 1.2, thresholdPct: 1, target: 45540, signal: 'NO SIGNAL', candidateSignal: 'LONG',
};

test('a new model version gets a separately pinned row and same-exchange settlement', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'hemi-ghost-outcomes-'));
  const file = join(folder, 'outcomes.json');
  try {
    const tracker = createOutcomeTracker(file);
    await tracker.update({ market, now: origin + 10, forecast: { '1h': estimate } });
    await tracker.update({ market, now: origin + 12, forecast: { '1h': { ...estimate, modelVersion: 'new-version' } } });
    assert.equal(tracker.status().pending, 2);

    const ready = targetTime + 301;
    await tracker.update({ market: { ...market, candles: [bar(targetTime, 46700)] }, now: ready });
    assert.equal(tracker.status().settled, 0, 'an exchange cache ending on the target candle may still contain a partial value');
    await tracker.update({ market: { mode: 'stale', source: 'kraken', candles: [] }, archives: { kraken: [bar(targetTime, 46700)] }, now: ready });
    assert.equal(tracker.status().settled, 0, 'a different exchange cannot settle the row');

    await tracker.update({ market: { mode: 'stale', source: 'kraken', candles: [] }, archives: { coinbase: [bar(targetTime, 45600)] }, now: ready });
    const log = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(log.pending.length, 0);
    assert.equal(log.settled.length, 2);
    const row = log.settled.find(item => item.prediction.modelVersion === 'new-version');
    assert.equal(row.prediction.signal, 'NO SIGNAL');
    assert.equal(row.prediction.candidateSignal, 'LONG');
    assert.equal(row.outcome.close, 45600);
    assert.equal(row.outcome.signal, 'LONG');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
