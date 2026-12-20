import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLLMConfirmation, evaluateCandidate } from '../lib/training.mjs';

function heldOutRows() {
  return Array.from({ length: 12 }, (_, index) => {
    const direction = index % 2 === 0 ? 1 : -1;
    const signal = direction > 0 ? 'LONG' : 'SHORT';
    return {
      id: `sample-${index}`,
      horizon: '1h',
      prediction: { signal, movePct: direction * 1.1, thresholdPct: 1 },
      outcome: index < 8 ? { signal, movePct: direction * 1.4 } : { signal: 'NO SIGNAL', movePct: direction * 0.3 },
    };
  });
}

const predictionsFrom = rows => new Map(rows.map(row => [row.id, row.outcome]));

test('held-out validation requires directional precision and competitive move error', () => {
  const rows = heldOutRows();
  const approved = evaluateCandidate(rows, predictionsFrom(rows))['1h'];
  assert.equal(approved.approved, true);
  assert.equal(approved.confirmedCalls, 8);
  assert.equal(approved.precision, 1);
  assert.equal(approved.modelMae, 0);

  const tooSmall = new Map(rows.map(row => [row.id, { signal: row.prediction.signal, movePct: 0.2 }]));
  assert.equal(evaluateCandidate(rows, tooSmall)['1h'].approved, false);

  const incomplete = predictionsFrom(rows.slice(1));
  assert.equal(evaluateCandidate(rows, incomplete)['1h'].approved, false);

  const onlyShort = rows.map(row => row.outcome.signal === 'LONG'
    ? { ...row, outcome: { signal: 'NO SIGNAL', movePct: 0.3 } } : row);
  assert.equal(evaluateCandidate(onlyShort, predictionsFrom(onlyShort))['1h'].approved, false);
});

test('the live LLM can confirm a large move but cannot create or reverse a signal', () => {
  const points = [{ time: 300, price: 44000 }, { time: 3900, price: 44572 }];
  const forecast = { signal: 'LONG', movePct: 1.3, thresholdPct: 1.1, points };
  for (const result of [undefined, { signal: 'LONG', movePct: 0.9 }, { signal: 'SHORT', movePct: -1.3 }]) {
    const blocked = applyLLMConfirmation(forecast, result);
    assert.equal(blocked.signal, 'NO SIGNAL');
    assert.strictEqual(blocked.points, points);
    assert.equal(blocked.movePct, forecast.movePct);
  }
  const long = { signal: 'LONG', movePct: 1.2 };
  assert.equal(applyLLMConfirmation(forecast, long).signal, 'LONG');
  assert.equal(applyLLMConfirmation({ ...forecast, signal: 'NO SIGNAL' }, long).signal, 'NO SIGNAL');
  assert.equal(applyLLMConfirmation({ ...forecast, thresholdPct: 1.5 }, long).signal, 'NO SIGNAL');
});
