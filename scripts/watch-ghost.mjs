import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const HORIZONS = { '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800 };
const VENUES = new Set(['coinbase', 'kraken']);
const SIGNALS = new Set(['LONG', 'SHORT', 'NO SIGNAL']);
const BAR_SECONDS = 300;
const PIN_TIMEOUT = 300;
const API_RETRY = 60;
const EXCHANGE_LAG = 20;
const asOf = () => Math.floor(Date.now() / 1000);
const iso = time => new Date(time * 1000).toISOString();
const validPrice = price => Number.isFinite(price) && price > 0;
const validTime = time => Number.isSafeInteger(time) && time > 0;
const barTime = time => validTime(time) && time % BAR_SECONDS === 0;
const samePrice = (a, b) => validPrice(a) && validPrice(b) && Math.abs(a - b) <= 0.000001;
const signedMove = (price, start) => (price - start) / start * 100;

async function readOptional(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

async function writeAtomic(path, data, { immutable = false } = {}) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600, flush: true });
    if (immutable) await link(temporary, path);
    else await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

function orderedRows(rows) {
  const byHorizon = new Map(rows.map(row => [row.horizon, row]));
  return Object.keys(HORIZONS).map(horizon => byHorizon.get(horizon));
}

function normalizedRow({ horizon, targetTime, target, low, high, signal, thresholdPct, candidateSignal, replayQualified, method, id }) {
  if (!Object.hasOwn(HORIZONS, horizon) || !barTime(targetTime) || !validPrice(target)) return null;
  return {
    horizon, targetTime, closeAt: targetTime + BAR_SECONDS, target,
    signal: SIGNALS.has(signal) ? signal : null,
    candidateSignal: SIGNALS.has(candidateSignal) ? candidateSignal : null,
    thresholdPct: validPrice(thresholdPct) ? thresholdPct : null,
    low: validPrice(low) && low <= target ? low : null,
    high: validPrice(high) && high >= target ? high : null,
    replayQualified: typeof replayQualified === 'boolean' ? replayQualified : null,
    method: typeof method === 'string' ? method : null,
    id: typeof id === 'string' ? id : null,
  };
}

function matchesRequest({ venue, version, quoteAt }, request) {
  return (!request.source || request.source === venue) && (!request.version || request.version === version) &&
    (!request.quoteAt || request.quoteAt === quoteAt);
}

export function cohortFromSnapshot(snapshot, request, now = asOf()) {
  const { market, forecast, model } = snapshot ?? {};
  const venue = market?.source;
  const quoteAt = market?.quoteAt;
  const startPrice = market?.price;
  if (market?.mode !== 'live' || !VENUES.has(venue) || !validPrice(startPrice) || !validTime(quoteAt) ||
      quoteAt > now || now - quoteAt > 45) return null;
  const version = model?.version ?? forecast?.['1h']?.modelVersion ?? null;
  if (!matchesRequest({ venue, version, quoteAt }, request)) return null;
  const rows = Object.entries(HORIZONS).map(([horizon, seconds]) => {
    const value = forecast?.[horizon];
    const anchor = value?.points?.[0];
    const terminal = value?.points?.at(-1);
    if (!barTime(anchor?.time) || anchor.time !== quoteAt - quoteAt % BAR_SECONDS ||
        !samePrice(anchor.price, startPrice) || !terminal || terminal.time !== anchor.time + seconds ||
        (value.modelVersion != null && value.modelVersion !== version)) return null;
    return normalizedRow({
      ...value, horizon, targetTime: terminal.time, target: terminal.price,
      low: terminal.low, high: terminal.high,
    });
  });
  if (rows.some(row => !row)) return null;
  return { venue, version, startPrice, quoteAt, pinSource: 'live snapshot', rows };
}

export function cohortFromOutcomes(log, request) {
  const groups = new Map();
  for (const record of [...(log?.pending ?? []), ...(log?.settled ?? [])]) {
    const { venue, horizon, prediction, features } = record;
    const { quoteAt, price: startPrice } = features ?? {};
    const version = prediction?.modelVersion ?? null;
    if (!VENUES.has(venue) || !validTime(quoteAt) || !validPrice(startPrice) ||
        !matchesRequest({ venue, version, quoteAt }, request) ||
        record.targetTime !== quoteAt - quoteAt % BAR_SECONDS + HORIZONS[horizon]) continue;
    const row = normalizedRow({ ...prediction, horizon, targetTime: record.targetTime, id: record.id });
    if (!row) continue;
    const key = JSON.stringify([venue, version, quoteAt, startPrice]);
    const group = groups.get(key) ?? { venue, version, quoteAt, startPrice, pinSource: 'recorded outcomes', rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  const newest = [...groups.values()]
    .filter(group => orderedRows(group.rows).every(Boolean))
    .sort((a, b) => b.quoteAt - a.quoteAt)[0];
  return newest ? { ...newest, rows: orderedRows(newest.rows) } : null;
}

export function actualFromLocal(row, cohort, outcomes, archive, now = asOf()) {
  if (now < row.closeAt) return null;
  const recorded = outcomes?.settled?.find(item =>
    item.venue === cohort.venue && item.horizon === row.horizon && item.targetTime === row.targetTime &&
    (!row.id || item.id === row.id) && item.features?.quoteAt === cohort.quoteAt &&
    samePrice(item.features?.price, cohort.startPrice) && samePrice(item.prediction?.target, row.target) &&
    (item.prediction?.modelVersion ?? null) === cohort.version &&
    validPrice(item.outcome?.close) && item.outcome.settledAt >= row.closeAt);
  if (recorded) return { price: recorded.outcome.close, origin: 'outcomes log' };
  if (cohort.venue !== 'coinbase' || archive?.source !== 'coinbase' || !validTime(archive.updatedAt) ||
      archive.updatedAt < row.closeAt) return null;
  const bar = archive.series?.candles?.bars?.find(candidate => candidate[0] === row.targetTime);
  return validPrice(bar?.[4]) ? { price: bar[4], origin: 'Coinbase archive' } : null;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(8500),
    headers: { Accept: 'application/json', 'User-Agent': 'Hemi-Test-Watcher/1.0' },
  });
  if (!response.ok) throw new Error(`${url.host} returned HTTP ${response.status}`);
  return response.json();
}

async function actualFromExchange(row, venue) {
  if (venue === 'coinbase') {
    const endpoint = new URL('https://api.exchange.coinbase.com/products/BTC-USD/candles');
    endpoint.search = new URLSearchParams({ granularity: '300', start: iso(row.targetTime), end: iso(row.closeAt) });
    const candles = await fetchJson(endpoint);
    const price = Array.isArray(candles) ? candles.find(item => item?.[0] === row.targetTime)?.[4] : null;
    return validPrice(price) ? { price, origin: 'Coinbase candle endpoint' } : null;
  }
  const endpoint = new URL('https://api.kraken.com/0/public/OHLC');
  endpoint.search = new URLSearchParams({ pair: 'XBTUSD', interval: '5', since: String(row.targetTime - BAR_SECONDS) });
  const data = await fetchJson(endpoint);
  const entries = Object.entries(data?.result ?? {}).filter(([key, value]) => key !== 'last' && Array.isArray(value));
  if (data?.error?.length || entries.length !== 1) throw new Error('Kraken returned an unexpected candle response');
  // Kraken always returns its currently forming candle last, even when requesting older rows.
  const value = entries[0][1].slice(0, -1).find(item => item?.[0] === row.targetTime)?.[4];
  const price = Number(value);
  return validPrice(price) ? { price, origin: 'Kraken candle endpoint' } : null;
}

function direction(change) {
  if (Math.abs(change) < 0.005) return 'Flat';
  return change > 0 ? 'Up' : 'Down';
}

export function compare(row, startPrice, actual) {
  const ghostError = Math.abs(actual.price - row.target);
  const flatError = Math.abs(actual.price - startPrice);
  const edge = flatError - ghostError;
  const predictedDirection = direction(row.target - startPrice);
  const actualDirection = direction(actual.price - startPrice);
  return {
    actualPrice: actual.price, source: actual.origin,
    predictedMovePct: signedMove(row.target, startPrice),
    actualMovePct: signedMove(actual.price, startPrice),
    ghostError, flatError,
    ghostErrorPct: ghostError / startPrice * 100,
    flatErrorPct: flatError / startPrice * 100,
    winner: Math.abs(edge) < 0.005 ? 'Tie' : edge > 0 ? 'Ghost' : 'Flat',
    predictedDirection, actualDirection, directionCorrect: predictedDirection === actualDirection,
    insideRange: row.low === null || row.high === null ? null : actual.price >= row.low && actual.price <= row.high,
  };
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const percent = value => `${value >= 0 ? '+' : ''}${value.toFixed(4)}%`;
const printable = text => String(text).replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');

function markdown(cohort, report) {
  const rows = report.rows.map(row => {
    const result = row.result;
    return [
      row.horizon, iso(row.closeAt), money.format(row.target), result ? money.format(result.actualPrice) : row.status,
      result ? `${money.format(result.ghostError)} / ${money.format(result.flatError)}` : '—',
      result?.winner ?? '—', result ? `${result.predictedDirection} / ${result.actualDirection}` : '—',
      row.signal ?? 'Unknown',
    ].map(printable).join(' | ');
  });
  const outcomes = report.rows.filter(row => row.result).map(row => (
    `- ${row.horizon} actual moved ${percent(row.result.actualMovePct)}. Ghost estimated ${percent(row.result.predictedMovePct)}. The close came from ${row.result.source}.`
  ));
  const counts = report.summary;
  return [
    `# Ghost forecast comparison`, '',
    `Pinned ${iso(cohort.quoteAt)} at ${money.format(cohort.startPrice)} on ${cohort.venue}. Model ${printable(cohort.version ?? 'unversioned')}.`, '',
    `Settled ${counts.settled} of ${cohort.rows.length}. Ghost wins ${counts.ghost}, flat wins ${counts.flat}, ties ${counts.ties}.`, '',
    '| Window | Target close (UTC) | Ghost | Actual / status | Ghost / flat error | Closer | Ghost / actual direction | Signal at capture |',
    '| --- | --- | ---: | ---: | ---: | --- | --- | --- |',
    ...rows.map(row => `| ${row} |`), '',
    ...outcomes, ...(outcomes.length ? [''] : []),
    'Flat uses the pinned starting quote. Each actual is the close of the exact five-minute target candle on the same exchange. Error ties are within half a cent. Live signal approval requires repeated evidence. A single result provides one comparison per horizon.', '',
  ].join('\n');
}

function parseCommand(argv) {
  const { values } = parseArgs({ args: argv, options: {
    name: { type: 'string' }, version: { type: 'string' }, source: { type: 'string' },
    existing: { type: 'boolean' }, 'pin-only': { type: 'boolean' }, 'quote-at': { type: 'string' },
    'poll-seconds': { type: 'string', default: '30' }, 'grace-minutes': { type: 'string', default: '120' },
    port: { type: 'string', default: process.env.PORT ?? '4173' },
  } });
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(values.name ?? '')) throw new Error('Provide a safe cohort name with --name');
  if (values.source && !VENUES.has(values.source)) throw new Error('Source must be coinbase or kraken');
  const integer = (name, min, max) => {
    const value = Number(values[name]);
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid --${name}`);
    return value;
  };
  return {
    ...values, quoteAt: values['quote-at'] ? integer('quote-at', 1, Number.MAX_SAFE_INTEGER) : null,
    pollSeconds: integer('poll-seconds', 5, 300), graceSeconds: integer('grace-minutes', 1, 1440) * 60,
    endpoint: new URL(`http://127.0.0.1:${integer('port', 1, 65535)}/api/snapshot`),
  };
}

async function watch(options) {
  const dataDirectory = resolve(process.env.HEMI_DATA_DIR?.trim() || join(ROOT, '.signal'));
  const directory = join(dataDirectory, 'ghost-comparisons', options.name);
  const cohortPath = join(directory, 'cohort.json');
  const reportPath = join(directory, 'report.json');
  const markdownPath = join(directory, 'report.md');
  const outcomesPath = join(dataDirectory, 'outcomes.json');
  const archivePath = join(dataDirectory, 'coinbase-history.json');
  let cohort = await readOptional(cohortPath);
  let snapshotFailure;
  const started = asOf();
  while (!cohort && asOf() < started + PIN_TIMEOUT) {
    if (options.existing) {
      cohort = cohortFromOutcomes(await readOptional(outcomesPath), options);
      if (!cohort) throw new Error('No complete recorded cohort matches the requested source, quote, and model');
    } else {
      try { cohort = cohortFromSnapshot(await fetchJson(options.endpoint), options); }
      catch (error) { snapshotFailure = error.message; }
    }
    if (!cohort) await sleep(Math.min(options.pollSeconds, 10) * 1000);
  }
  if (!cohort) throw new Error(`No coherent matching live forecast appeared before the pin deadline${snapshotFailure ? ` (${snapshotFailure})` : ''}`);
  if (cohort.schema !== 1) {
    cohort = { schema: 1, pinnedAt: asOf(), ...cohort };
    try { await writeAtomic(cohortPath, `${JSON.stringify(cohort, null, 2)}\n`, { immutable: true }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      cohort = await readOptional(cohortPath);
    }
  }
  if (cohort?.schema !== 1 || !matchesRequest(cohort, options)) throw new Error('Existing cohort conflicts with the requested filters');
  console.log(`Pinned ${cohort.venue} ${iso(cohort.quoteAt)}. Final target closes ${iso(cohort.rows.at(-1).closeAt)}.`);

  const attempted = new Map();
  let report = await readOptional(reportPath);
  let previousKey;
  while (true) {
    const previousResults = new Map(report?.rows?.filter(row => row.result).map(row => [row.horizon, row.result]));
    const now = asOf();
    const due = cohort.rows.some(row => row.closeAt <= now && !previousResults.has(row.horizon));
    const [outcomes, archive] = due ? await Promise.all([
      readOptional(outcomesPath), cohort.venue === 'coinbase' ? readOptional(archivePath) : null,
    ]) : [];
    const rows = await Promise.all(cohort.rows.map(async row => {
      let result = previousResults.get(row.horizon);
      if (result) return { ...row, status: 'Settled', result };
      if (row.closeAt > now) return { ...row, status: 'Pending', result: null };
      let actual = actualFromLocal(row, cohort, outcomes, archive, now);
      if (!actual && !options['pin-only'] && now >= row.closeAt + EXCHANGE_LAG &&
          now - (attempted.get(row.horizon) ?? 0) >= API_RETRY) {
        attempted.set(row.horizon, now);
        try { actual = await actualFromExchange(row, cohort.venue); }
        catch (error) { console.warn(`${row.horizon} settlement retry. ${error.message}`); }
      }
      if (actual) result = compare(row, cohort.startPrice, actual);
      const status = result ? 'Settled' : now >= row.closeAt + options.graceSeconds ? 'Unavailable' : 'Awaiting close data';
      return { ...row, status, result: result ?? null };
    }));
    const summary = { settled: 0, ghost: 0, flat: 0, ties: 0 };
    for (const { result } of rows) {
      if (!result) continue;
      summary.settled++;
      summary[result.winner === 'Tie' ? 'ties' : result.winner.toLowerCase()]++;
    }
    const complete = rows.every(row => row.status === 'Settled' || row.status === 'Unavailable');
    const key = JSON.stringify(rows.map(({ status, result }) => [status, result]));
    if (key !== previousKey) {
      report = { schema: 1, name: options.name, venue: cohort.venue, version: cohort.version, quoteAt: cohort.quoteAt,
        startPrice: cohort.startPrice, updatedAt: now, complete, summary, rows };
      await writeAtomic(reportPath, `${JSON.stringify(report, null, 2)}\n`);
      await writeAtomic(markdownPath, markdown(cohort, report));
      console.log(`${summary.settled}/${rows.length} settled. Ghost wins ${summary.ghost}, flat wins ${summary.flat}, ties ${summary.ties}. ${markdownPath}`);
      previousKey = key;
    }
    if (options['pin-only'] || complete) {
      if (complete && summary.settled !== rows.length) process.exitCode = 2;
      return;
    }
    await sleep(options.pollSeconds * 1000);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await watch(parseCommand(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
