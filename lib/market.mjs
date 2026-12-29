const PERIOD = 300;
const HISTORY_SIZE = 2400;
const MINUTE = 60;
const MINUTE_HISTORY_SIZE = 700;
const MINUTE_REFRESH_SECONDS = 15;
const MINUTE_MAX_AGE = 150;
const COINBASE = 'https://api.exchange.coinbase.com/products/BTC-USD';
const KRAKEN = 'https://api.kraken.com/0/public';
const EMPTY = Object.freeze([]);
const seconds = () => Math.floor(Date.now() / 1000);
const candleStart = time => Math.floor(time / PERIOD) * PERIOD;

async function request(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Signal-BTC/1.0' },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`Exchange returned ${response.status}`);
  return response.json();
}

function normalize(rows) {
  return [...new Map(rows.filter(row => (
    Number.isInteger(row.time) && [row.open, row.high, row.low, row.close].every(
      value => Number.isFinite(value) && value > 0,
    ) && Number.isFinite(row.volume) && row.volume >= 0 &&
    row.low <= Math.min(row.open, row.close) && row.high >= Math.max(row.open, row.close)
  )).map(row => [row.time, row])).values()].sort((a, b) => a.time - b.time);
}

function bucketRange(end, count, period = PERIOD) {
  const start = new Date((end - count * period) * 1000).toISOString();
  return new URLSearchParams({ start, end: new Date(end * 1000).toISOString(), granularity: period });
}

const coinbaseBar = ([time, low, high, open, close, volume]) => ({ time, low, high, open, close, volume });
const krakenBar = ([time, open, high, low, close, , volume]) => (
  { time, open: +open, high: +high, low: +low, close: +close, volume: +volume }
);

async function coinbaseHistory(previous, now) {
  const end = Math.floor(now / PERIOD) * PERIOD + PERIOD;
  const recent = request(`${COINBASE}/candles?${bucketRange(end, previous.length ? 20 : 250)}`);
  const backfillEnds = !previous.length ? [250, 500, 750].map(offset => end - offset * PERIOD)
    : previous.length < HISTORY_SIZE ? [previous[0].time] : [];
  const batches = await Promise.allSettled([
    ...backfillEnds.map(before => request(`${COINBASE}/candles?${bucketRange(before, 250)}`)), recent,
  ]);
  if (batches.at(-1).status === 'rejected') throw batches.at(-1).reason;
  const parsed = batches.flatMap(batch => batch.status === 'fulfilled' ? batch.value : []).map(coinbaseBar);
  return normalize([...previous, ...parsed]).slice(-HISTORY_SIZE);
}

async function coinbaseMinuteHistory(previous, now) {
  const end = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  const seed = previous.length < 650 || previous.at(-1).time < end - 20 * MINUTE;
  const ends = seed ? [end - 480 * MINUTE, end - 240 * MINUTE, end] : [end];
  const batches = await Promise.allSettled(ends.map(before =>
    request(`${COINBASE}/candles?${bucketRange(before, seed ? 240 : 20, MINUTE)}`)
  ));
  if (batches.at(-1).status === 'rejected') throw batches.at(-1).reason;
  return batches.flatMap(batch => batch.status === 'fulfilled' && Array.isArray(batch.value) ? batch.value : [])
    .filter(Array.isArray).map(coinbaseBar);
}

async function krakenResult(endpoint) {
  const payload = await request(`${KRAKEN}/${endpoint}`);
  if (payload.error?.length || !payload.result) throw new Error('Kraken feed unavailable');
  return Object.entries(payload.result).find(([key]) => key !== 'last')?.[1];
}

const providers = {
  coinbase: {
    label: 'Coinbase Exchange',
    history: coinbaseHistory,
    minuteHistory: coinbaseMinuteHistory,
    async quote() {
      const data = await request(`${COINBASE}/ticker`);
      return { price: Number(data.price), time: Math.floor(Date.parse(data.time) / 1000) };
    },
  },
  kraken: {
    label: 'Kraken',
    async history(previous) {
      const rows = await krakenResult('OHLC?pair=XBTUSD&interval=5');
      return normalize([...previous, ...rows.map(krakenBar)]).slice(-HISTORY_SIZE);
    },
    async minuteHistory(previous) {
      const since = previous.at(-1)?.time;
      const page = since ? `&since=${since - 3 * MINUTE}` : '';
      const rows = await krakenResult(`OHLC?pair=XBTUSD&interval=1${page}`);
      return rows.filter(Array.isArray).map(krakenBar);
    },
    async quote() {
      const data = await krakenResult('Ticker?pair=XBTUSD');
      return { price: Number(data.c[0]), time: seconds() };
    },
  },
};

function summarize({ candles, price, quoteAt, source, mode, label }) {
  const day = candles.filter(candle => candle.time >= quoteAt - 86400);
  const base = day[0]?.open ?? price;
  return {
    candles,
    price,
    quoteAt,
    source,
    mode,
    label,
    changePct: (price / base - 1) * 100,
    high: Math.max(price, ...day.map(candle => candle.high)),
    low: Math.min(price, ...day.map(candle => candle.low)),
    volume: day.reduce((sum, candle) => sum + candle.volume, 0),
  };
}

export function combineMarketHistory(current, archived, now, previous) {
  // The tail of a cached response may have been fetched before that candle closed.
  const latest = current.at(-1);
  const skipTail = Boolean(latest && latest.time + PERIOD <= now);
  if (previous?.current === current && previous.archived === archived && previous.skipTail === skipTail) return previous;
  const observed = skipTail ? current.slice(0, -1) : current;
  let bars = observed;
  if (archived.length) {
    const byTime = new Map(archived.map(bar => [bar.time, bar]));
    for (const bar of observed) byTime.set(bar.time, bar);
    bars = [...byTime.values()].sort((left, right) => left.time - right.time);
  }
  return { current, archived, skipTail, bars };
}

const DEMO_BARS = 8 * 288;

function demoMarket(now, includeMinutes) {
  const end = Math.floor(now / PERIOD) * PERIOD;
  const anchor = 1800000000;
  const wave = (index, phase = 0) => (
    index * 3.4 + 420 * Math.sin(index * .028 + phase) +
    118 * Math.cos(index * .14) + 45 * Math.sin(index * .65) +
    27 * Math.sin(index * 2.44)
  );
  const currentIndex = (end - anchor) / PERIOD;
  const mid = 98450 + 320 * Math.sin(currentIndex * .012);
  const candles = Array.from({ length: DEMO_BARS }, (_, index) => {
    const step = currentIndex + index - (DEMO_BARS - 1);
    const close = mid + wave(step) - wave(currentIndex);
    const open = mid + wave(step - 1) - wave(currentIndex);
    const high = Math.max(open, close) + 18 + 38 * (1 + Math.sin(step * 1.59)) / 2;
    const low = Math.min(open, close) - 20 - 31 * (1 + Math.cos(step * 1.7)) / 2;
    const volume = 6 + Math.abs(close - open) / 5 + 14 * Math.abs(Math.sin(step * 2.19)) ** 6;
    return { time: end + (index - (DEMO_BARS - 1)) * PERIOD, close, open, high, low, volume };
  });
  const price = mid + 16 * Math.sin(now * .071) + 12 * Math.sin(now * .017);
  const last = candles.at(-1);
  last.close = price;
  last.high = Math.max(last.high, price);
  last.low = Math.min(last.low, price);
  const market = summarize({ candles, price, quoteAt: now, source: 'demo', mode: 'demo', label: 'Simulated market' });
  if (!includeMinutes) return market;
  const minuteStart = Math.floor(now / MINUTE) * MINUTE;
  const demoPrice = time => mid + wave((time - anchor) / PERIOD) - wave(currentIndex);
  const minuteCandles = Array.from({ length: MINUTE_HISTORY_SIZE }, (_, index) => {
    const time = minuteStart - (MINUTE_HISTORY_SIZE - 1 - index) * MINUTE;
    const open = demoPrice(time);
    const close = time === minuteStart ? price : demoPrice(time + MINUTE);
    const range = 4 + Math.abs(close - open) * 0.3;
    return { time, open, close, high: Math.max(open, close) + range, low: Math.min(open, close) - range, volume: range / 2 };
  });
  return {
    ...market,
    minuteCandles, minuteMode: 'demo', minuteUpdatedAt: now,
  };
}

export function createMarketFeed({ demo = false, includeMinutes = true } = {}) {
  const cache = new Map();
  const minutesBySource = new Map();
  let active;
  let pending;
  let lastAttempt = 0;

  async function refreshProvider(source, now) {
    const previous = cache.get(source);
    const provider = providers[source];
    const rollover = candleStart(now);
    const missingCurrent = previous?.candles.at(-1)?.time < rollover;
    const delay = missingCurrent || (source === 'coinbase' && previous?.candles.length < HISTORY_SIZE) ? 10 : 30;
    const needsCandles = !previous || candleStart(previous.candlesAttemptAt) !== rollover ||
      now - previous.candlesAttemptAt >= delay;
    const [quoteResult, candlesResult] = await Promise.allSettled([
      provider.quote(),
      needsCandles ? provider.history(previous?.candles ?? [], now) : previous.candles,
    ]);
    const quote = quoteResult.value;
    const candles = candlesResult.value ?? previous?.candles;
    if (!quote || !Number.isFinite(quote.price) || quote.price <= 0 ||
        !Number.isFinite(quote.time) || Math.abs(seconds() - quote.time) > 60 ||
        !candles || candles.length < 120 || Math.abs(seconds() - candles.at(-1).time) > 660) {
      throw new Error('Current market snapshot unavailable');
    }
    const snapshot = {
      candles, price: quote.price, quoteAt: quote.time, source, mode: 'live', label: provider.label,
      candlesAttemptAt: needsCandles ? now : previous.candlesAttemptAt,
    };
    cache.set(source, snapshot);
    return snapshot;
  }

  async function refresh(now) {
    const order = active?.source === 'kraken' ? ['kraken', 'coinbase'] : ['coinbase', 'kraken'];
    for (const source of order) {
      try {
        active = await refreshProvider(source, now);
        return;
      } catch {
        // Keep the last real market snapshot for explicitly stale display.
      }
    }
    if (active) active.mode = 'stale';
  }

  async function refreshMinutes(source, entry, now) {
    try {
      const incoming = await providers[source].minuteHistory(entry.candles, now);
      const timestamp = seconds();
      const candles = normalize([...entry.candles, ...incoming])
        .filter(row => row.time % MINUTE === 0 && row.time <= timestamp).slice(-MINUTE_HISTORY_SIZE);
      if (!incoming.length || !candles.length || timestamp - candles.at(-1).time > MINUTE_MAX_AGE) {
        throw new Error('Current one-minute candles unavailable');
      }
      entry.candles = candles;
      entry.updatedAt = timestamp;
      entry.failed = false;
    } catch {
      entry.failed = true;
    } finally {
      entry.pending = undefined;
    }
  }

  function minuteSnapshot(source, mode, now) {
    let entry = minutesBySource.get(source);
    if (!entry) {
      entry = { candles: [], updatedAt: null, attemptedAt: -Infinity };
      minutesBySource.set(source, entry);
    }
    if (mode === 'live' && !entry.pending && now - entry.attemptedAt >= MINUTE_REFRESH_SECONDS) {
      entry.attemptedAt = now;
      entry.pending = refreshMinutes(source, entry, now);
    }
    const isLive = mode === 'live' && !entry.failed && now - entry.updatedAt <= 45 &&
      now - entry.candles.at(-1)?.time <= MINUTE_MAX_AGE;
    return {
      minuteCandles: entry.candles,
      minuteMode: entry.candles.length ? (isLive ? 'live' : 'stale') : 'unavailable',
      minuteUpdatedAt: entry.updatedAt,
    };
  }

  return {
    get() {
      const now = seconds();
      if (demo) return demoMarket(now, includeMinutes);
      if (!pending && (!lastAttempt || now - lastAttempt >= (active?.mode === 'live' ? 5 : 15))) {
        lastAttempt = now;
        pending = refresh(now).finally(() => { pending = undefined; });
      }
      if (!active) {
        const market = {
          candles: EMPTY, price: null, quoteAt: null, source: null, mode: 'offline',
          label: 'Waiting for exchange data', changePct: null, high: null, low: null, volume: null,
        };
        return includeMinutes ? { ...market, minuteCandles: EMPTY, minuteMode: 'unavailable', minuteUpdatedAt: null } : market;
      }
      const mode = now - active.quoteAt > 45 ? 'stale' : active.mode;
      const market = summarize({ ...active, mode });
      return includeMinutes ? { ...market, ...minuteSnapshot(active.source, mode, now) } : market;
    },
  };
}
