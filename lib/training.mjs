import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootstrapHistoricalOutcomes, buildPredictionRequests, buildTrainingDataset } from './training-data.mjs';

const HORIZONS = ['1h', '2h', '4h', '8h'];
const SIGNALS = new Set(['LONG', 'SHORT', 'NO SIGNAL']);
const MAX_MOVE = 20;
const HISTORY_MINIMUM = 650;
const INFERENCE_INTERVAL = 30;
const PREDICTION_LIFETIME = 60;
const RETRY_DELAY = 120;
const JSON_LOG_LIMIT = 1024 * 1024;
const OUTPUT_LIMIT = 256 * 1024;
const RUN_NAME = /^run-[0-9a-f-]{36}$/;
const EVALUATION_REVISION = 4;
const MIN_TRAINING_STEPS = 80;
const TRAINING_BATCH_SIZE = 2;
const MAX_TRAINING_ROWS = 500 * TRAINING_BATCH_SIZE;

const nowInSeconds = () => Math.floor(Date.now() / 1000);
const asLines = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
const direction = movePct => movePct > 0 ? 'LONG' : movePct < 0 ? 'SHORT' : 'NO SIGNAL';

function completedDetail(validationMode, approvedHorizons, retained = false) {
  if (validationMode === 'awaiting-forward') {
    return approvedHorizons.length
      ? 'Adapter trained on settled live outcomes. Forward validation is pending. The previous adapter remains active.'
      : 'Adapter trained on settled live outcomes. Forward validation is pending.';
  }
  if (retained) return 'Challenger trained. The previously validated adapter remains active.';
  return approvedHorizons.length ? 'Validated horizons require agreement from both models.'
    : 'Adapter trained. No horizons met validation criteria.';
}

function fitRows(rows) {
  const recent = rows.slice(-MAX_TRAINING_ROWS);
  if (recent.length % TRAINING_BATCH_SIZE === 0) return recent;
  // MLX drops a partial batch. Keep all current live rows by preferring to cut a replay row.
  const historical = recent.findIndex(row => row.origin === 'historical');
  return recent.filter((_, index) => index !== Math.max(0, historical));
}

function permittedSignal(prediction, thresholdPct) {
  if (!Number.isFinite(thresholdPct) || thresholdPct <= 0 || !Number.isFinite(prediction?.movePct)) return 'NO SIGNAL';
  return Math.abs(prediction.movePct) >= thresholdPct && prediction.signal === direction(prediction.movePct)
    ? prediction.signal : 'NO SIGNAL';
}

export function applyLLMConfirmation(estimate, result) {
  const usable = Number.isFinite(result?.movePct) && Math.abs(result.movePct) <= MAX_MOVE ? result : undefined;
  const annotated = { ...estimate, llm: usable ?? null };
  const expected = permittedSignal(estimate, estimate.thresholdPct);
  if (estimate.signal !== 'NO SIGNAL' && (expected === 'NO SIGNAL' || permittedSignal(usable, estimate.thresholdPct) !== expected)) {
    annotated.signal = 'NO SIGNAL';
    annotated.reason = usable ? 'The validated LLM did not confirm a large move in the same direction.'
      : 'Waiting for a fresh confirmation from the validated LLM.';
  }
  return annotated;
}

function decodePredictions(stdout, requests) {
  const requested = new Set(requests.map(row => row.id));
  const predictions = new Map();
  const seen = new Set();
  for (const line of stdout.trim().split('\n').filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch { throw new Error('Local inference returned malformed JSON.'); }
    if (!requested.has(row?.id) || seen.has(row.id)) throw new Error('Local inference returned unexpected request IDs.');
    seen.add(row.id);
    if (SIGNALS.has(row.signal) && Number.isFinite(row.movePct) && Math.abs(row.movePct) <= MAX_MOVE &&
        (row.signal === 'NO SIGNAL' || row.signal === direction(row.movePct))) {
      predictions.set(row.id, { signal: row.signal, movePct: row.movePct });
    }
  }
  if (seen.size !== requested.size) throw new Error('Local inference did not return all requests.');
  return predictions;
}

export function evaluateCandidate(test, predictions) {
  return Object.fromEntries(HORIZONS.map(horizon => {
    const rows = test.filter(row => row.horizon === horizon);
    let examples = 0;
    let llmError = 0;
    let baselineError = 0;
    let baselineCalls = 0;
    let baselineCorrect = 0;
    let confirmedCalls = 0;
    let confirmedCorrect = 0;
    const correctlyConfirmed = { LONG: 0, SHORT: 0 };
    let largeMoves = 0;
    for (const row of rows) {
      const prediction = predictions.get(row.id);
      const { prediction: baseline, outcome } = row;
      if (!Number.isFinite(outcome?.movePct) || !Number.isFinite(baseline?.movePct)) continue;
      const actual = permittedSignal(outcome, baseline.thresholdPct);
      if (actual !== 'NO SIGNAL') largeMoves++;
      const baselineSignal = permittedSignal(baseline, baseline.thresholdPct);
      if (baselineSignal !== 'NO SIGNAL') {
        baselineCalls++;
        if (baselineSignal === actual) baselineCorrect++;
      }
      if (!prediction) continue;
      examples++;
      baselineError += Math.abs(baseline.movePct - outcome.movePct);
      llmError += Math.abs(prediction.movePct - outcome.movePct);
      const confirmed = permittedSignal(prediction, baseline.thresholdPct);
      if (confirmed !== 'NO SIGNAL' && confirmed === baselineSignal) {
        confirmedCalls++;
        if (confirmed === actual) {
          confirmedCorrect++;
          correctlyConfirmed[actual]++;
        }
      }
    }
    const baselineMae = examples ? baselineError / examples : null;
    const modelMae = examples ? llmError / examples : null;
    const baselinePrecision = baselineCalls ? baselineCorrect / baselineCalls : null;
    const precision = confirmedCalls ? confirmedCorrect / confirmedCalls : null;
    const approved = rows.length >= 10 && examples === rows.length && largeMoves >= 3 &&
      confirmedCalls >= Math.max(3, Math.ceil(baselineCalls / 2)) &&
      correctlyConfirmed.LONG >= 1 && correctlyConfirmed.SHORT >= 1 &&
      precision >= Math.max(0.65, baselinePrecision ?? 0) && modelMae <= baselineMae;
    return [horizon, {
      examples, heldOut: rows.length, largeMoves, modelMae, baselineMae,
      baselineCalls, confirmedCalls, baselinePrecision, precision, correctlyConfirmed, approved,
    }];
  }));
}

function runPython(python, script, args, { input, timeout, onLog }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(python, [script, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        LANG: process.env.LANG,
        PYTHONUNBUFFERED: '1',
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        TOKENIZERS_PARALLELISM: 'false',
      },
    });
    let stdout = '';
    let logs = '';
    let failure;
    function stop(message) {
      if (!failure) failure = new Error(message);
      child.kill('SIGKILL');
    }
    const timer = setTimeout(() => stop('The local model worker exceeded its time limit.'), timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (onLog) logs = (logs + chunk).slice(-JSON_LOG_LIMIT);
      else if (stdout.length + chunk.length <= OUTPUT_LIMIT) stdout += chunk;
      else stop('The local model worker exceeded its output limit.');
    });
    child.stderr.on('data', chunk => { logs = (logs + chunk).slice(-JSON_LOG_LIMIT); });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') stop('The local model worker stopped accepting input.');
    });
    child.on('error', error => {
      failure = new Error(error.code === 'ENOENT' ? 'The local MLX Python runtime is missing.' : 'Could not start the local model worker.');
    });
    child.on('close', async code => {
      clearTimeout(timer);
      try {
        if (onLog) await onLog(logs);
        if (failure) throw failure;
        if (code !== 0) {
          if (!onLog && logs) console.error(`Hemi model worker: ${logs.slice(-1000).trim()}`);
          throw new Error(`The local model worker exited with code ${code ?? 'unknown'}.`);
        }
        resolveRun(stdout);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(input);
  });
}

async function optionalJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function outcomeWatermark(rows) {
  return Math.max(0, ...rows.map(row => row.outcome?.settledAt).filter(Number.isFinite));
}

export function createTrainingSupervisor({
  root = process.cwd(),
  dataDirectory,
  python = process.env.HEMI_LLM_PYTHON ?? process.env.SIGNAL_LLM_PYTHON,
  enabled = (process.env.HEMI_LLM ?? process.env.SIGNAL_LLM) !== '0',
  retrainAfter = Number(process.env.HEMI_LLM_RETRAIN_AFTER ?? process.env.SIGNAL_LLM_RETRAIN_AFTER ?? 4),
} = {}) {
  const configRoot = root instanceof URL ? fileURLToPath(root) : root;
  const localDir = resolve(configRoot, '.signal');
  const stateDir = resolve(dataDirectory ?? localDir);
  const dir = resolve(stateDir, 'llm');
  const manifestPath = resolve(dir, 'manifest.json');
  const outcomesPath = resolve(stateDir, 'outcomes.json');
  const executable = python || resolve(localDir, 'llm-venv', 'bin', 'python');
  const script = resolve(configRoot, 'training', 'llm_worker.py');
  const requiredLive = Number.isSafeInteger(retrainAfter) && retrainAfter > 0 ? retrainAfter : 4;
  let manifest = null;
  let initialized = !enabled;
  let loading;
  let busy = false;
  let checkAt = 0;
  let retryAt = 0;
  let inferenceAt = 0;
  let inference;
  let history = { venue: null, bars: 0, examples: [] };
  let publicStatus = {
    state: enabled ? 'waiting' : 'disabled',
    detail: enabled ? 'Waiting for exchange history and settled outcomes.' : 'Local LLM training is disabled.',
    updatedAt: null,
    liveExamples: 0,
    liveTrainingExamples: 0,
    trainingExamples: 0,
    historicalExamples: 0,
    validationExamples: 0,
    validationMode: null,
    trainedAt: null,
    approvedHorizons: [],
    metrics: {},
    inferenceAt: null,
  };

  function report(changes) {
    publicStatus = { ...publicStatus, ...changes, updatedAt: nowInSeconds() };
  }

  async function loadManifest() {
    if (initialized) return;
    const saved = await optionalJson(manifestPath, null);
    if (saved && saved.version === 1 && RUN_NAME.test(saved.run) && Array.isArray(saved.approvedHorizons)) {
      const currentEvaluation = saved.evaluationRevision === EVALUATION_REVISION;
      manifest = {
        ...saved,
        approvedHorizons: currentEvaluation ? HORIZONS.filter(horizon => saved.approvedHorizons.includes(horizon)) : [],
      };
      report({
        trainedAt: manifest.trainedAt,
        approvedHorizons: manifest.approvedHorizons,
        metrics: manifest.metrics ?? {},
        validationExamples: manifest.validationExamples ?? 0,
        validationMode: manifest.validationMode ?? 'historical',
        historicalExamples: manifest.historicalExamples ?? 0,
        liveTrainingExamples: manifest.liveTrainingExamples ?? 0,
        trainingExamples: manifest.trainingExamples ?? 0,
        state: manifest.approvedHorizons.length ? 'active' : 'trained',
        detail: !currentEvaluation ? 'The saved adapter needs validation under the current criteria.'
          : completedDetail(manifest.validationMode, manifest.approvedHorizons, Boolean(manifest.latestRun && manifest.latestRun !== manifest.run)),
      });
    }
    initialized = true;
  }

  function loadOnce() {
    loading ??= loadManifest().finally(() => { loading = undefined; });
    return loading;
  }

  if (enabled) loadOnce().catch(() => {});

  async function predict(adapter, rows, timeout = 90_000) {
    if (!rows.length) return new Map();
    const requests = rows.map(({ id, messages }) => ({ id, messages }));
    const stdout = await runPython(executable, script, ['predict', '--adapter', adapter], {
      input: asLines(requests), timeout,
    });
    return decodePredictions(stdout, requests);
  }

  async function train(market, now, liveRows, consumeLive) {
    if (history.venue !== market.source || market.candles.length >= history.bars + 500 || !history.examples.length) {
      report({ state: 'training', detail: 'Replaying historical exchange candles to build training examples.' });
      history = {
        venue: market.source,
        bars: market.candles.length,
        examples: await bootstrapHistoricalOutcomes({ market, now, maxOrigins: market.candles.length >= 5500 ? 375 : 120 }),
      };
    }
    const rows = buildTrainingDataset({ historical: history.examples, liveRows: consumeLive ? liveRows : [], now });
    const chronologicalLive = rows.train.some(row => row.origin === 'live');
    const warmup = consumeLive && (!chronologicalLive || rows.train.length < 32 || rows.valid.length < 8)
      ? rows.liveFit : null;
    const train = fitRows(warmup?.train ?? rows.train);
    const valid = warmup?.valid ?? rows.valid;
    const liveTrainingExamples = train.filter(row => row.origin === 'live').length;
    // A warm-up fit may use historic diagnostics, but only later live outcomes can qualify a live-trained adapter.
    const test = warmup ? [] : rows.test.filter(row => !liveTrainingExamples || row.origin === 'live');
    const validationMode = liveTrainingExamples ? (test.length ? 'forward-live' : 'awaiting-forward') : 'historical';
    if (consumeLive && !liveTrainingExamples) {
      retryAt = nowInSeconds() + 60;
      report({ detail: 'Waiting for usable settled live outcomes for training.' });
      return;
    }
    if (train.length < 32 || valid.length < 8 || (!liveTrainingExamples && test.length < 8)) {
      retryAt = nowInSeconds() + 60;
      report({ state: 'waiting', detail: 'Waiting for more examples to hold out an independent validation window.' });
      return;
    }
    const run = `run-${randomUUID()}`;
    const runDir = resolve(dir, run);
    const dataset = resolve(runDir, 'data');
    const adapter = resolve(runDir, 'adapter');
    await mkdir(dataset, { recursive: true, mode: 0o700 });
    let completed = false;
    try {
      await Promise.all([
        writeFile(resolve(dataset, 'train.jsonl'), asLines(train.map(({ messages }) => ({ messages }))), { mode: 0o600 }),
        writeFile(resolve(dataset, 'valid.jsonl'), asLines(valid.map(({ messages }) => ({ messages }))), { mode: 0o600 }),
      ]);
      report({ state: 'training', detail: `Fine-tuning SmolLM2 with ${train.length} examples${liveTrainingExamples ? `, including ${liveTrainingExamples} settled live outcomes` : ''}.` });
      const iterations = Math.max(MIN_TRAINING_STEPS, train.length / TRAINING_BATCH_SIZE);
      await runPython(executable, script, ['train', '--dataset', dataset, '--output', adapter, '--iters', String(iterations)], {
        timeout: 15 * 60_000,
        onLog: logs => writeFile(resolve(runDir, 'training.log'), logs, { mode: 0o600 }),
      });
      await Promise.all(['adapters.safetensors', 'adapter_config.json'].map(file => access(resolve(adapter, file))));
      const trainedAt = nowInSeconds();
      let metrics = {};
      if (test.length) {
        report({ state: 'validating', detail: `Testing the trained adapter on ${test.length} held-out ${liveTrainingExamples ? 'live ' : ''}outcomes.` });
        metrics = evaluateCandidate(test, await predict(adapter, test, 12 * 60_000));
      }
      const candidateHorizons = HORIZONS.filter(horizon => metrics[horizon]?.approved);
      const retainIncumbent = manifest?.approvedHorizons.some(horizon => !candidateHorizons.includes(horizon));
      const approvedHorizons = retainIncumbent ? manifest.approvedHorizons : candidateHorizons;
      const next = {
        version: 1, evaluationRevision: EVALUATION_REVISION,
        run: retainIncumbent ? manifest.run : run, latestRun: run,
        trainedAt, approvedHorizons, metrics, liveTrainingExamples, trainingExamples: train.length,
        historyBars: history.bars, historicalExamples: rows.bootstrapCount, liveExamples: rows.liveCount,
        validationExamples: test.length, validationMode,
        outcomesThrough: consumeLive ? outcomeWatermark(liveRows) : (manifest?.outcomesThrough ?? 0),
      };
      const temporary = resolve(dir, `${run}.manifest.tmp`);
      try {
        await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flush: true });
        await rename(temporary, manifestPath);
      } finally {
        await rm(temporary, { force: true }).catch(() => {});
      }
      completed = true;
      const previousRun = manifest?.evaluationRevision !== EVALUATION_REVISION ? manifest?.run : undefined;
      manifest = next;
      if (!retainIncumbent) {
        inference = undefined;
        inferenceAt = 0;
      }
      report({
        state: approvedHorizons.length ? 'active' : 'trained',
        detail: completedDetail(validationMode, approvedHorizons, retainIncumbent),
        trainedAt, approvedHorizons, metrics, inferenceAt: inference?.asOf ?? null,
        historicalExamples: rows.bootstrapCount, liveTrainingExamples, trainingExamples: train.length,
        validationExamples: test.length, validationMode,
      });
      // Keep the active adapter and latest candidate along with their logs.
      const old = (await readdir(dir, { withFileTypes: true })).filter(entry =>
        entry.isDirectory() && RUN_NAME.test(entry.name) && ![run, next.run, previousRun].includes(entry.name));
      await Promise.all(old.map(entry => rm(resolve(dir, entry.name), { recursive: true, force: true }))).catch(() => {});
    } finally {
      await rm(dataset, { recursive: true, force: true }).catch(() => {});
      if (!completed) {
        // Keep only the most recent failed run outside the active manifest.
        try {
          const previous = (await readdir(dir, { withFileTypes: true })).filter(entry =>
            entry.isDirectory() && RUN_NAME.test(entry.name) && ![run, manifest?.run, manifest?.latestRun].includes(entry.name));
          await Promise.all(previous.map(entry => rm(resolve(dir, entry.name), { recursive: true, force: true })));
        } catch { /* Preserve the worker error. */ }
      }
    }
  }

  async function refreshInference(input) {
    const { market, now } = input;
    if (!manifest?.approvedHorizons.length || now - inferenceAt < INFERENCE_INTERVAL) return;
    inferenceAt = now;
    const requests = buildPredictionRequests(input).filter(row => manifest.approvedHorizons.includes(row.id));
    if (!requests.length) return;
    const adapter = resolve(dir, manifest.run, 'adapter');
    const predictions = await predict(adapter, requests);
    inference = { venue: market.source, quoteAt: market.quoteAt, price: market.price, asOf: now, predictions };
    if (publicStatus.state === 'error') {
      report({ state: 'active', detail: 'The validated adapter is producing live estimates.', inferenceAt: now });
    } else report({ inferenceAt: now });
  }

  async function run(input) {
    await loadOnce();
    const { market, now } = input;
    if (now >= checkAt && now >= retryAt) {
      checkAt = now + 20;
      const { settled } = await optionalJson(outcomesPath, { settled: [] });
      if (!Array.isArray(settled)) throw new Error('The live outcome log could not be read.');
      const newExamples = settled.filter(row => row.outcome?.settledAt > (manifest?.outcomesThrough ?? 0)).length;
      report({ liveExamples: settled.length });
      const moreHistory = manifest && !manifest.liveTrainingExamples &&
        manifest.historyBars < 1400 && market.candles.length >= manifest.historyBars + 750;
      const expandedArchive = input.archiveReady && market.candles.length >= 5500 &&
        market.candles.length >= (manifest?.historyBars ?? 0) + 1800;
      const needsReevaluation = manifest?.evaluationRevision !== EVALUATION_REVISION;
      const consumeLive = newExamples >= requiredLive || ((expandedArchive || needsReevaluation) && settled.length > 0);
      if (market.candles.length >= HISTORY_MINIMUM && (needsReevaluation || consumeLive || moreHistory || expandedArchive)) {
        await train(market, now, settled, consumeLive);
        return;
      }
    }
    await refreshInference(input);
  }

  return {
    update(input) {
      if (!enabled || busy || input.market?.mode !== 'live' || !Number.isFinite(input.now)) return;
      busy = true;
      run(input).catch(error => {
        retryAt = nowInSeconds() + RETRY_DELAY;
        // Keep filesystem paths and provider details out of the API.
        const detail = /^(?:The local model worker|The local MLX Python runtime|Could not start the local model worker)/.test(error.message)
          ? error.message : 'The local model job failed. See the server log for details.';
        console.error(`Hemi LLM: ${error.message}`);
        report({ state: 'error', detail });
      }).finally(() => { busy = false; });
    },
    status() { return publicStatus; },
    apply({ market, forecast }) {
      if (!enabled || market.mode !== 'live') return forecast;
      if (!initialized) {
        return Object.fromEntries(Object.entries(forecast).map(([horizon, estimate]) => [horizon,
          estimate.signal === 'NO SIGNAL' ? estimate : {
            ...estimate, signal: 'NO SIGNAL', reason: 'Loading local model validation status.',
          },
        ]));
      }
      if (!manifest?.approvedHorizons.length) return forecast;
      const fresh = inference?.venue === market.source && market.quoteAt >= inference.quoteAt &&
        market.quoteAt - inference.quoteAt <= PREDICTION_LIFETIME &&
        Math.floor(market.quoteAt / 300) === Math.floor(inference.quoteAt / 300) &&
        Math.abs(market.price / inference.price - 1) <= 0.0015;
      return Object.fromEntries(Object.entries(forecast).map(([horizon, estimate]) => {
        if (!manifest.approvedHorizons.includes(horizon)) return [horizon, estimate];
        const result = fresh ? inference.predictions.get(horizon) : undefined;
        return [horizon, applyLLMConfirmation(estimate, result ? { ...result, asOf: inference.asOf } : undefined)];
      }));
    },
  };
}
