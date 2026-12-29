import model from './range-model.json' with { type: 'json' };

// Fitted by research/train.py. The feature order here must match build() and clock() there.
const BAR_SECONDS = 300;
const DAY = 86_400;
const FLOOR = 1e-4;
const VOLATILITY_WINDOWS = [3, 12, 48, 288, 2016];
const RANGE_WINDOWS = [3, 12, 48];
const LONGEST = Math.max(...VOLATILITY_WINDOWS);
const MAX_GAP_SHARE = 0.02;
export const RANGE_MODEL_VERSION = model.version;
export const RANGE_COVERAGE = model.coverage;

const positive = value => Number.isFinite(value) && value > 0;

function clockFeatures(origin, steps) {
  const angle = 2 * Math.PI * (origin % DAY) / DAY;
  let weekendBars = 0;
  for (let offset = 0; offset < steps; offset++) {
    const weekday = (Math.floor((origin + offset * BAR_SECONDS) / DAY) + 3) % 7; // Monday is 0.
    if (weekday >= 5) weekendBars++;
  }
  const weekend = weekendBars / steps;
  return [
    ...[1, 2, 3].flatMap(harmonic => [Math.sin(harmonic * angle), Math.cos(harmonic * angle)]),
    weekend, weekend * Math.sin(angle), weekend * Math.cos(angle),
  ];
}

// `bars` must be closed five-minute candles in time order.
export function createVolatilityModel(bars) {
  const squared = [0];
  const parkinson = [0];
  for (const [index, bar] of bars.entries()) {
    const previous = bars[index - 1];
    const change = previous && bar.time - previous.time === BAR_SECONDS ? Math.log(bar.close / previous.close) : 0;
    const spread = positive(bar.high) && positive(bar.low) ? Math.log(bar.high / bar.low) : 0;
    squared.push(squared[index] + change ** 2);
    parkinson.push(parkinson[index] + spread ** 2 / (4 * Math.log(2)));
  }

  function recentFeatures(index) {
    const bar = bars[index];
    const elapsed = width => (bar.time - bars[index - width]?.time) / BAR_SECONDS;
    // Recent windows must be complete. The longest ones tolerate a brief exchange outage.
    if (!(elapsed(48) === 48 && elapsed(LONGEST) <= LONGEST * (1 + MAX_GAP_SHARE))) return null;
    const hourly = (sums, width) => Math.log(Math.sqrt(Math.max(0, 12 * (sums[index + 1] - sums[index + 1 - width]) / width)) + FLOOR);
    return [
      ...VOLATILITY_WINDOWS.map(width => hourly(squared, width)),
      ...RANGE_WINDOWS.map(width => hourly(parkinson, width)),
    ];
  }

  // Expected realized volatility, as a log return over the whole window that opens when bar `index` closes.
  return function volatilityAfter(index, horizon) {
    const recent = recentFeatures(index);
    if (!recent) return null;
    const { steps, weights: [intercept, ...weights] } = model.horizons[horizon];
    const features = [...recent, ...clockFeatures(bars[index].time + BAR_SECONDS, steps)];
    return Math.max(0, Math.exp(features.reduce((sum, value, position) => sum + value * weights[position], intercept)) - FLOOR);
  };
}

// Adds the range that should contain the price 80% of the time. The Ghost path itself is unchanged.
// `backfill` holds older candles from another exchange, for venues that only serve a few days.
export function addLikelyRanges(forecast, candles, backfill = []) {
  const startTime = Object.values(forecast)[0]?.points[0]?.time;
  const oldest = candles?.[0]?.time;
  const bars = [...backfill.filter(bar => bar.time < oldest), ...(candles ?? [])].filter(bar => bar.time < startTime && positive(bar.close));
  if (bars.at(-1)?.time !== startTime - BAR_SECONDS) return forecast;
  const volatilityAfter = createVolatilityModel(bars.slice(-LONGEST * 2));
  const last = Math.min(bars.length, LONGEST * 2) - 1;
  return Object.fromEntries(Object.entries(forecast).map(([horizon, estimate]) => {
    const volatility = model.horizons[horizon] ? volatilityAfter(last, horizon) : null;
    if (volatility === null) return [horizon, estimate];
    const { steps, radius } = model.horizons[horizon];
    const { price } = estimate.points[0];
    const points = estimate.points.map(({ time }, offset) => {
      const width = radius * volatility * Math.sqrt(offset / steps);
      return { time, low: price * Math.exp(-width), high: price * Math.exp(width) };
    });
    return [horizon, {
      ...estimate,
      range: {
        version: RANGE_MODEL_VERSION, coverage: RANGE_COVERAGE, volatilityPct: 100 * volatility,
        movePct: 100 * Math.expm1(radius * volatility), low: points.at(-1).low, high: points.at(-1).high, points,
      },
    }];
  }));
}
