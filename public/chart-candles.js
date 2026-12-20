const SOURCE_SECONDS = 300;
const intervals = new Set([300, 900, 1800]);

export function aggregateCandles(candles, interval, quoteAt, price) {
  if (!intervals.has(interval)) throw new RangeError('Unsupported candle interval');
  const groups = new Map();
  const currentBucket = Math.floor(quoteAt / interval) * interval;
  for (const candle of candles) {
    const { time, open, close, high, low, volume } = candle;
    if (!Number.isSafeInteger(time) || time % SOURCE_SECONDS || time > quoteAt) continue;
    const start = Math.floor(time / interval) * interval;
    let group = groups.get(start);
    if (!group) {
      group = {
        candle: { time: start, open, close, high, low, volume },
        nextTime: time + SOURCE_SECONDS,
        contiguous: time === start,
      };
      groups.set(start, group);
      continue;
    }
    if (time !== group.nextTime) group.contiguous = false;
    group.nextTime = time + SOURCE_SECONDS;
    group.candle.close = close;
    group.candle.high = Math.max(group.candle.high, high);
    group.candle.low = Math.min(group.candle.low, low);
    group.candle.volume += volume;
  }
  const current = groups.get(currentBucket);
  if (current?.nextTime > quoteAt && Number.isFinite(price) && price > 0) {
    current.candle.close = price;
    current.candle.high = Math.max(current.candle.high, price);
    current.candle.low = Math.min(current.candle.low, price);
  }
  return [...groups.values()].filter(({ candle, nextTime, contiguous }) => (
    contiguous && (nextTime === candle.time + interval || candle.time === currentBucket)
  )).map(({ candle, nextTime }) => ({ ...candle, closeTime: Math.min(nextTime, quoteAt) }));
}
