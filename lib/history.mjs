import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const SOURCE = 'coinbase';
const ENDPOINT = 'https://api.exchange.coinbase.com/products/BTC-USD/candles';
const PAGE_SIZE = 240;
const REQUEST_SPACING_MS = 800;
const MAX_WAIT_SECONDS = 120;
const SAVE_INTERVAL_MS = 8000;
const DAY = 86400;
const POLICIES = [
  { key: 'candles', seconds: 300, age: 30 * DAY, headRetry: 600 },
  { key: 'minuteCandles', seconds: 60, age: 7 * DAY, headRetry: 180 },
];
const EMPTY = Object.freeze([]);
const clock = () => Math.floor(Date.now() / 1000);

function earliestTime(now, policy) {
  return Math.floor(now / policy.seconds) * policy.seconds - policy.age;
}

function validBar(bar, policy, now) {
  return Number.isSafeInteger(bar?.time) && bar.time % policy.seconds === 0 &&
    bar.time >= earliestTime(now, policy) && bar.time + policy.seconds <= now &&
    [bar.open, bar.high, bar.low, bar.close].every(value => Number.isFinite(value) && value > 0) &&
    bar.low <= Math.min(bar.open, bar.close) && bar.high >= Math.max(bar.open, bar.close) &&
    Number.isFinite(bar.volume) && bar.volume >= 0;
}

function decodeBar(row) {
  const [time, low, high, open, close, volume] = row;
  return { time, low, high, open, close, volume };
}

function encodeBar({ time, low, high, open, close, volume }) {
  return [time, low, high, open, close, volume];
}

function sameBar(a, b) {
  return a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume;
}

function mergeBars(series, incoming, now, replace) {
  const ageLimit = earliestTime(now, series);
  let changed = series.bars[0]?.time < ageLimit;
  const byTime = new Map(series.bars.filter(bar => bar.time >= ageLimit).map(bar => [bar.time, bar]));
  for (const bar of incoming) {
    if (!validBar(bar, series, now)) continue;
    const existing = byTime.get(bar.time);
    if (existing && (!replace || sameBar(existing, bar))) continue;
    byTime.set(bar.time, bar);
    changed = true;
  }
  if (changed) series.bars = [...byTime.values()].sort((a, b) => a.time - b.time);
  return changed;
}

function firstAtOrAfter(bars, time) {
  let left = 0;
  let right = bars.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (bars[middle].time < time) left = middle + 1;
    else right = middle;
  }
  return left;
}

function covered(series, start, end) {
  const first = firstAtOrAfter(series.bars, start);
  const last = first + (end - start) / series.seconds - 1;
  return series.bars[first]?.time === start && series.bars[last]?.time === end - series.seconds;
}

function nextPage(series, now) {
  const width = series.seconds * PAGE_SIZE;
  const end = Math.floor(now / series.seconds) * series.seconds;
  const limit = earliestTime(now, series);
  const current = Math.floor((end - 1) / width) * width;
  const mostRecentBar = series.bars.at(-1)?.time ?? 0;
  if (current + width > end && mostRecentBar < end - series.seconds * 2 && now >= series.nextHeadAt) {
    return { start: current, end, page: null };
  }
  for (let page = current; page + width > limit; page -= width) {
    if (page + width > end || series.checked.has(page)) continue;
    const start = Math.max(page, limit);
    if (!covered(series, start, page + width)) return { start, end: page + width, page };
  }
  return null;
}

async function fetchPage(series, { start, end }) {
  const search = new URLSearchParams({
    start: new Date(start * 1000).toISOString(),
    end: new Date(end * 1000).toISOString(),
    granularity: String(series.seconds),
  });
  const response = await fetch(`${ENDPOINT}?${search}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'Hemi-BTC/1.0' },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`Coinbase history returned ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body) || body.some(row => !Array.isArray(row) || row.length < 6)) {
    throw new Error('Coinbase history returned an invalid candle page');
  }
  return body.map(decodeBar).filter(bar => bar.time >= start && bar.time < end);
}

async function loadArchive(path, series, now) {
  let data;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (data?.version !== 1 || data.source !== SOURCE || !data.series) {
    throw new Error('Unsupported Coinbase archive format');
  }
  for (const interval of series) {
    const stored = data.series[interval.key];
    if (!Array.isArray(stored?.bars) || !Array.isArray(stored?.checked)) {
      throw new Error('Invalid Coinbase archive interval');
    }
  }
  for (const interval of series) {
    const stored = data.series[interval.key];
    const latest = stored.bars.at(-1)?.[0];
    const intervalNow = interval.enabled || !Number.isSafeInteger(latest) ? now : latest + interval.seconds;
    const width = interval.seconds * PAGE_SIZE;
    const cutoff = earliestTime(intervalNow, interval);
    mergeBars(interval, stored.bars.filter(Array.isArray).map(decodeBar), intervalNow, true);
    interval.checked = new Set(stored.checked.filter(page => Number.isSafeInteger(page) &&
      page % width === 0 && page + width > cutoff && page + width <= intervalNow));
  }
  return Number.isSafeInteger(data.updatedAt) ? data.updatedAt : null;
}

async function saveArchive(directory, path, series, updatedAt) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const payload = {
    version: 1,
    source: SOURCE,
    updatedAt,
    series: Object.fromEntries(series.map(interval => [interval.key, {
      bars: interval.bars.map(encodeBar),
      checked: [...interval.checked],
    }])),
  };
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(payload), { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function createHistoricalArchive({ root = process.cwd(), dataDirectory, includeMinutes = true } = {}) {
  const base = root instanceof URL ? fileURLToPath(root) : root;
  const directory = resolve(dataDirectory ?? resolve(base, '.signal'));
  const file = resolve(directory, 'coinbase-history.json');
  const series = POLICIES.map(policy => ({
    ...policy, enabled: policy.key === 'candles' || includeMinutes, bars: [], checked: new Set(), nextHeadAt: 0,
  }));
  let phase = 'loading';
  let loaded = false;
  let running;
  let input;
  let consumedInput;
  let cursor = 0;
  let dirty = false;
  let failures = 0;
  let retryAt = null;
  let updatedAt = null;
  let lastError = null;
  let lastWrite = 0;
  let lastRequest = 0;

  function mergeLatest() {
    if (input === consumedInput) return;
    const { market, now } = input;
    for (const interval of series) {
      if (!interval.enabled) continue;
      const venueBars = market?.mode === 'live' && market.source === SOURCE ? market[interval.key] : null;
      // The latest row in a cached venue response may still have been forming when fetched.
      const closed = Array.isArray(venueBars) ? venueBars.slice(0, -1) : EMPTY;
      if (mergeBars(interval, closed, now, false)) {
        updatedAt = now;
        dirty = true;
      }
      const width = interval.seconds * PAGE_SIZE;
      const cutoff = earliestTime(now, interval);
      for (const page of interval.checked) {
        if (page + width <= cutoff) {
          interval.checked.delete(page);
          dirty = true;
        }
      }
    }
    consumedInput = input;
  }

  async function flush(force = false) {
    if (!dirty || (!force && Date.now() - lastWrite < SAVE_INTERVAL_MS)) return;
    await saveArchive(directory, file, series, updatedAt);
    lastWrite = Date.now();
    dirty = false;
  }

  async function synchronize() {
    if (!loaded) {
      if (retryAt && input.now < retryAt) return;
      updatedAt = await loadArchive(file, series, input.now);
      loaded = true;
    }
    for (;;) {
      mergeLatest();
      const { now } = input;
      if (retryAt && now < retryAt) break;
      const candidates = [series[cursor], series[1 - cursor]];
      const interval = candidates.find(series => series.enabled && nextPage(series, now));
      if (!interval) {
        await flush(true);
        phase = 'ready';
        failures = 0;
        retryAt = null;
        lastError = null;
        return;
      }
      const page = nextPage(interval, now);
      phase = 'backfilling';
      const delay = REQUEST_SPACING_MS - (Date.now() - lastRequest);
      if (delay > 0) await sleep(delay);
      lastRequest = Date.now();
      const bars = await fetchPage(interval, page);
      if (mergeBars(interval, bars, input.now, true)) dirty = true;
      if (page.page === null) interval.nextHeadAt = input.now + interval.headRetry;
      else {
        interval.checked.add(page.page);
        dirty = true;
      }
      cursor = 1 - series.indexOf(interval);
      updatedAt = input.now;
      failures = 0;
      retryAt = null;
      lastError = null;
      await flush();
    }
    await flush(true);
  }

  return {
    update(market, now = clock()) {
      if (!Number.isSafeInteger(now) || now <= 0 || market?.mode === 'demo') return running;
      input = { market, now };
      if (!running) {
        running = synchronize().catch(async error => {
          failures++;
          retryAt = input.now + Math.min(MAX_WAIT_SECONDS, 5 * 2 ** failures);
          lastError = error.message;
          phase = 'retrying';
          await flush(true).catch(() => {});
        }).finally(() => { running = undefined; });
      }
      return running;
    },
    get(source) {
      return {
        candles: source === SOURCE ? series[0].bars : EMPTY,
        minuteCandles: source === SOURCE ? series[1].bars : EMPTY,
      };
    },
    status() {
      return {
        source: SOURCE,
        state: phase,
        candles: series[0].bars.length,
        minuteCandles: series[1].bars.length,
        targetCandles: series[0].age / series[0].seconds,
        targetMinuteCandles: series[1].age / series[1].seconds,
        oldestCandleAt: series[0].bars[0]?.time ?? null,
        newestCandleAt: series[0].bars.at(-1)?.time ?? null,
        oldestMinuteAt: series[1].bars[0]?.time ?? null,
        newestMinuteAt: series[1].bars.at(-1)?.time ?? null,
        updatedAt,
        retryAt,
        lastError,
      };
    },
  };
}
