const ENDPOINT = 'https://api.alternative.me/fng/?limit=1';
const MINUTE = 60_000;
const REFRESH_INTERVAL = 15 * MINUTE;
const RETRY_INTERVAL = 5 * MINUTE;
const MAX_READING_AGE = 30 * 60 * MINUTE;
const LABELS = new Set(['Extreme Fear', 'Fear', 'Neutral', 'Greed', 'Extreme Greed']);
const UNAVAILABLE = { value: null, label: null, updatedAt: null, status: 'unavailable' };

async function readIndex(fetchIndex, now) {
  const response = await fetchIndex(ENDPOINT, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) throw new Error('Fear & Greed Index unavailable');

  const payload = await response.json();
  const reading = payload?.data?.[0];
  const value = Number(reading?.value);
  const timestamp = Number(reading?.timestamp) * 1_000;
  const label = reading?.value_classification;
  if (payload?.metadata?.error || !/^\d{1,3}$/.test(reading?.value) || value > 100 ||
      !/^\d+$/.test(reading?.timestamp) || timestamp <= 0 || timestamp > now + MINUTE ||
      !LABELS.has(label)) {
    throw new Error('Invalid Fear & Greed Index reading');
  }
  return { value, label, timestamp };
}

export function createFearGreedFeed({ fetchIndex = fetch, now = Date.now } = {}) {
  let reading;
  let nextAt = 0;
  let pending;
  let refreshFailed = false;

  return {
    get() {
      const checkedAt = now();
      if (!pending && checkedAt >= nextAt) {
        pending = readIndex(fetchIndex, checkedAt).then(result => {
          if (!reading || result.timestamp >= reading.timestamp) reading = result;
          refreshFailed = result.timestamp < reading.timestamp;
          nextAt = now() + REFRESH_INTERVAL;
        }).catch(() => {
          refreshFailed = true;
          nextAt = now() + RETRY_INTERVAL;
        }).finally(() => { pending = undefined; });
      }
      if (!reading) return UNAVAILABLE;
      return {
        value: reading.value,
        label: reading.label,
        updatedAt: new Date(reading.timestamp).toISOString(),
        status: refreshFailed || checkedAt - reading.timestamp > MAX_READING_AGE ? 'stale' : 'live',
      };
    },
  };
}
