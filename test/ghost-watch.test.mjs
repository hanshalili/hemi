import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actualFromLocal, cohortFromOutcomes, cohortFromSnapshot, compare } from '../scripts/watch-ghost.mjs';

const horizons = { '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800 };
const start = 18_000;
const snapshot = {
  market: { mode: 'live', source: 'coinbase', price: 1000, quoteAt: start + 20 },
  model: { version: 'fixture' },
  forecast: Object.fromEntries(Object.entries(horizons).map(([horizon, length]) => [horizon, {
    points: [{ time: start, price: 1000 }, { time: start + length, price: 1010, low: 980, high: 1030 }],
    modelVersion: 'fixture', signal: 'NO SIGNAL', thresholdPct: 2, target: 999,
  }])),
};

function records(market = snapshot.market, modelVersion = 'fixture') {
  return Object.entries(horizons).map(([horizon, length]) => ({
    id: `${market.source}-${market.quoteAt}-${horizon}`,
    venue: market.source,
    horizon,
    targetTime: market.quoteAt - market.quoteAt % 300 + length,
    features: { quoteAt: market.quoteAt, price: market.price },
    prediction: { modelVersion, target: 1010, low: 980, high: 1030, signal: 'NO SIGNAL', thresholdPct: 2 },
  }));
}

test('pinning uses every exact model endpoint and matches a fresh live source and version', () => {
  const cohort = cohortFromSnapshot(snapshot, { source: 'coinbase', version: 'fixture' }, start + 21);
  assert.equal(cohort.rows.length, 4);
  assert.equal(cohort.rows[0].target, 1010);
  assert.equal(cohort.rows[0].closeAt, start + 3600 + 300);
  assert.equal(cohort.rows[3].closeAt, start + 28800 + 300);
  assert.equal(cohortFromSnapshot(snapshot, { version: 'other' }, start + 21), null);
  assert.equal(cohortFromSnapshot(snapshot, { source: 'kraken' }, start + 21), null);
  assert.equal(cohortFromSnapshot(snapshot, {}, start + 66), null);
  assert.equal(cohortFromSnapshot({ ...snapshot, market: { ...snapshot.market, mode: 'stale' } }, {}, start + 21), null);
});

test('existing pins combine pending and settled rows only when all four belong to one exact quote and version', () => {
  const complete = records();
  const differentTime = records({ ...snapshot.market, quoteAt: start + 25 }).slice(0, 2);
  const differentVersion = records(snapshot.market, 'other').slice(2);
  const differentSource = records({ ...snapshot.market, source: 'kraken' }).slice(2);
  const log = { pending: [complete[0], complete[1], ...differentTime, ...differentVersion, ...differentSource], settled: complete.slice(2) };
  const pinned = cohortFromOutcomes(log, { source: 'coinbase', version: 'fixture' });
  assert.ok(pinned);
  assert.equal(pinned.quoteAt, start + 20);
  assert.deepEqual(pinned.rows.map(row => row.id), complete.map(row => row.id));
  assert.equal(cohortFromOutcomes({ ...log, settled: [] }, {}), null);
});

test('settlement requires an exact closed candle on the same exchange, and prefers the matching outcomes log', () => {
  const existing = records();
  const cohort = cohortFromOutcomes({ pending: existing }, {});
  const row = cohort.rows[0];
  const now = row.closeAt + 1;
  const archive = { source: 'coinbase', updatedAt: now, series: { candles: { bars: [
    [row.targetTime - 300, 995, 1010, 999, 1007, 1],
    [row.targetTime, 1000, 1020, 1000, 1015, 2],
    [row.targetTime + 300, 1010, 1020, 1015, 1011, 1],
  ] } } };
  const accepted = { ...existing[0], outcome: { close: 1016, settledAt: now } };
  assert.equal(actualFromLocal(row, cohort, { settled: [accepted] }, archive, row.closeAt - 1), null);
  assert.equal(actualFromLocal(row, cohort, null, { ...archive, source: 'kraken' }, now), null);
  assert.deepEqual(actualFromLocal(row, cohort, { settled: [accepted] }, archive, now), { price: 1016, origin: 'outcomes log' });
  const different = { ...accepted, features: { ...accepted.features, quoteAt: cohort.quoteAt + 1 } };
  assert.deepEqual(actualFromLocal(row, cohort, { settled: [different] }, archive, now), { price: 1015, origin: 'Coinbase archive' });
  assert.equal(actualFromLocal({ ...row, targetTime: row.targetTime + 900 }, cohort, null, archive, now), null);
});

test('one settled comparison uses the exact pinned baseline and never infers trade approval', () => {
  const cohort = cohortFromSnapshot(snapshot, {}, start + 21);
  const row = cohort.rows[0];
  const ghostWins = compare(row, cohort.startPrice, { price: 1015, origin: 'fixture' });
  assert.deepEqual([ghostWins.winner, ghostWins.ghostError, ghostWins.flatError, ghostWins.directionCorrect], ['Ghost', 5, 15, true]);
  assert.equal(ghostWins.approved, undefined);
  assert.equal(compare(row, cohort.startPrice, { price: 990, origin: 'fixture' }).winner, 'Flat');
  assert.equal(compare(row, cohort.startPrice, { price: 1005, origin: 'fixture' }).winner, 'Tie');
});
