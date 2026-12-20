import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bootstrapHistoricalOutcomes, buildTrainingDataset } from '../lib/training-data.mjs';

const barSeconds = 300;
const market = {
  mode: 'live',
  source: 'coinbase',
  candles: Array.from({ length: 540 }, (_, index) => {
    const close = 45000 + 205 * Math.sin(index / 8) + 80 * Math.sin(index / 3) + index * 2;
    return {
      time: 1_800_000_000 + index * barSeconds,
      open: close - 14,
      close,
      low: close - 35,
      high: close + 24,
      volume: 12 + index % 9,
    };
  }),
};
const now = market.candles.at(-1).time + barSeconds;

const history = await bootstrapHistoricalOutcomes({ market, now });

test('historical features and forecasts never use their future target candles', async () => {
  const original = history.find(row => row.horizon === '1h');
  assert.ok(original, 'the historical replay should produce a 1h example');
  const amendedMarket = {
    ...market,
    candles: market.candles.map(candle => candle.time === original.targetTime
      ? { ...candle, close: candle.close * 1.02, high: candle.high * 1.02 }
      : candle),
  };
  const revised = (await bootstrapHistoricalOutcomes({ market: amendedMarket, now }))
    .find(row => row.id === original.id);
  assert.deepEqual(revised.features, original.features);
  assert.deepEqual(revised.prediction, original.prediction);
  assert.notEqual(revised.outcome.movePct, original.outcome.movePct);
  assert.equal(original.outcome.settledAt, original.targetTime + barSeconds);
});

test('training and evaluation are chronological and keep later labels out of training', () => {
  const { train, valid, test: heldOut } = buildTrainingDataset({ historical: history, now });
  assert.ok(train.length > 0 && valid.length > 0 && heldOut.length > 0);
  const featureWindow = 24 * barSeconds;
  assert.ok(Math.max(...train.map(row => row.outcome.settledAt)) <= valid[0].observedAt - featureWindow);
  assert.ok(Math.max(...valid.map(row => row.outcome.settledAt)) <= heldOut[0].observedAt - featureWindow);
  assert.ok(heldOut.every(row => row.messages.every(message => message.role !== 'assistant')));
  assert.ok(train.every(row => row.messages.at(-1).role === 'assistant'));
});

test('the first settled batch trains a candidate while forward approval waits', () => {
  const template = history.find(row => row.horizon === '1h');
  const liveRows = Array.from({ length: 4 }, (_, index) => {
    const observedAt = now + (index + 1) * 3600;
    const targetTime = observedAt + 3600;
    return {
      ...template,
      id: `live-${index}`,
      observedAt,
      targetTime,
      features: { ...template.features, quoteAt: observedAt },
      prediction: { ...template.prediction, thresholdPct: 1 },
      outcome: { close: template.features.price * 1.001, movePct: 0.1, signal: 'NO SIGNAL', settledAt: targetTime + barSeconds },
    };
  });
  const data = buildTrainingDataset({ historical: history, liveRows, now: now + 6 * 3600 });
  assert.equal(data.train.filter(row => row.origin === 'live').length, 0);
  assert.equal(data.liveFit.liveTrainingExamples, 4);
  assert.equal(data.liveFit.promotionEligible, false);
  assert.deepEqual(data.liveFit.train.filter(row => row.origin === 'live').map(row => row.id), liveRows.map(row => row.id));
  const trainedIds = new Set(data.liveFit.train.map(row => row.id));
  assert.ok(data.liveFit.valid.length > 0);
  assert.ok(data.liveFit.valid.every(row => row.origin === 'historical' && !trainedIds.has(row.id)));
});
