const MINUTE = 60;
const HISTORY_LIMIT = 10_500;
const LOOKBACK = 18;
const SHAPE_STEPS = [1, 3, 6, 12, LOOKBACK];
const MAX_MATCHES = 24;
const MAX_REPLAY = 64;
const RECENCY_WINDOW = 2 * 86400;
const MAX_QUOTE_AGE = 20;
const HORIZONS = {
  '5m': { steps: 5, minMatches: 10, minReplay: 24, floorPct: 0.15 },
  '15m': { steps: 15, minMatches: 8, minReplay: 16, floorPct: 0.24 },
  '30m': { steps: 30, minMatches: 6, minReplay: 10, floorPct: 0.34 },
};

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const positive = value => Number.isFinite(value) && value > 0;
const returnPct = value => Math.expm1(value) * 100;
const direction = value => value > 0 ? 'LONG' : 'SHORT';

function closedBars(candles, asOf) {
  const unique = new Map();
  for (const bar of candles) {
    if (!Number.isSafeInteger(bar?.time) || bar.time % MINUTE !== 0 || bar.time + MINUTE > asOf || !positive(bar.close)) continue;
    unique.set(bar.time, bar);
  }
  return [...unique.values()].sort((a, b) => a.time - b.time).slice(-HISTORY_LIMIT);
}

function beginsWithBars(left, right) {
  return left.length <= right.length && left.every((bar, index) => {
    const other = right[index];
    return bar.time === other.time && bar.close === other.close && bar.high === other.high &&
      bar.low === other.low && bar.volume === other.volume;
  });
}

function contiguous(bars, first, last) {
  return first >= 0 && last < bars.length && bars[last].time - bars[first].time === (last - first) * MINUTE;
}

function profilesOf(bars, logs) {
  const variance = [0];
  const volume = [0];
  const range = [0];
  for (const [index, bar] of bars.entries()) {
    variance.push(variance[index] + (index ? (logs[index] - logs[index - 1]) ** 2 : 0));
    volume.push(volume[index] + (positive(bar.volume) ? bar.volume : 0));
    range.push(range[index] + (positive(bar.low) && positive(bar.high) ? Math.max(0, Math.log(bar.high / bar.low)) : 0));
  }
  return bars.map((_, index) => {
    const first = index - LOOKBACK;
    if (!contiguous(bars, first, index)) return null;
    const volatility = Math.max(0.00006, Math.sqrt((variance[index + 1] - variance[first + 1]) / LOOKBACK));
    const windowVolume = volume[index + 1] - volume[first + 1];
    const recentVolume = volume[index + 1] - volume[index - 4];
    const relativeVolume = windowVolume ? (recentVolume / 5) / (windowVolume / LOOKBACK) : 1;
    return {
      volatility,
      logVolatility: Math.log(volatility),
      shape: SHAPE_STEPS.map(steps => (logs[index] - logs[index - steps]) / (volatility * Math.sqrt(steps))),
      volume: Math.log(clamp(relativeVolume, 0.2, 5)),
      range: clamp((range[index + 1] - range[index - 4]) / (5 * volatility), 0, 9),
    };
  });
}

function matchPatterns(bars, profiles, anchor, steps) {
  const query = profiles[anchor];
  if (!query) return [];

  const candidates = [];
  for (let index = LOOKBACK; index + steps <= anchor - LOOKBACK; index++) {
    const candidate = profiles[index];
    // Both the historical pattern and its fully observed outcome precede the query window.
    if (!candidate || !contiguous(bars, index, index + steps)) continue;
    let shapeDistance = 0;
    for (let feature = 0; feature < SHAPE_STEPS.length; feature++) {
      shapeDistance += (candidate.shape[feature] - query.shape[feature]) ** 2;
    }
    const distance = shapeDistance / SHAPE_STEPS.length + 0.26 * (candidate.logVolatility - query.logVolatility) ** 2 +
      0.12 * (candidate.volume - query.volume) ** 2 + 0.025 * (candidate.range - query.range) ** 2;
    if (distance > 4) continue;
    const age = (bars[anchor].time - bars[index].time) / RECENCY_WINDOW;
    candidates.push({ index, rank: distance + 0.12 * age });
  }

  candidates.sort((a, b) => a.rank - b.rank);
  const matches = [];
  const spacing = Math.max(LOOKBACK, steps);
  for (const candidate of candidates) {
    // Keep target windows distinct and avoid counting consecutive versions of one pattern.
    if (matches.some(match => Math.abs(candidate.index - match.index) < spacing)) continue;
    matches.push({
      index: candidate.index,
      weight: Math.exp(-candidate.rank / 1.5),
      scale: clamp((query.volatility / profiles[candidate.index].volatility) ** 0.55, 0.55, 1.65),
    });
    if (matches.length === MAX_MATCHES) break;
  }
  return matches;
}

function matchDistribution(matches, logs, steps) {
  const outcomes = matches.map(({ index, weight, scale }) => ({
    value: clamp((logs[index + steps] - logs[index]) * scale, -0.15, 0.15), weight,
  })).sort((a, b) => a.value - b.value);
  const totalWeight = outcomes.reduce((sum, outcome) => sum + outcome.weight, 0);
  let seen = 0;
  const percentile = fraction => {
    for (const item of outcomes) {
      seen += item.weight;
      if (seen >= fraction * totalWeight) return item.value;
    }
    return 0;
  };
  const low = percentile(0.2);
  seen = 0;
  const median = percentile(0.5);
  seen = 0;
  const high = percentile(0.8);
  const agreeing = outcomes.filter(item => Math.sign(item.value) === Math.sign(median))
    .reduce((sum, item) => sum + item.weight, 0);
  return { low, median, high, agreement: totalWeight && median ? agreeing / totalWeight : 0 };
}

function volatilityRegime(profiles, anchor) {
  const volatility = profiles[anchor]?.volatility ?? 0.00055;
  const history = profiles.slice(Math.max(0, anchor - 160), Math.max(0, anchor - LOOKBACK))
    .flatMap(profile => profile ? [profile.volatility] : []).sort((a, b) => a - b);
  const ratio = history.length ? volatility / history[Math.floor(history.length / 2)] : 1;
  const stress = clamp(ratio - 1.2, 0, 2);
  return { volatility, shrink: 0.65 * (1 - 0.22 * stress), buffer: 1 + 0.35 * stress };
}

function replayObservation(bars, logs, profiles, anchor, { steps, minMatches }) {
  if (!contiguous(bars, anchor, anchor + steps)) return null;
  const matches = matchPatterns(bars, profiles, anchor, steps);
  if (matches.length < minMatches) return null;
  const { median } = matchDistribution(matches, logs, steps);
  return {
    estimate: returnPct(median * volatilityRegime(profiles, anchor).shrink),
    actual: returnPct(logs[anchor + steps] - logs[anchor]),
  };
}

function replayCalibration(bars, logs, profiles, policy, observations) {
  const { steps, minReplay } = policy;
  let samples = 0;
  let correct = 0;
  let error = 0;
  let baselineError = 0;
  let updatedAt = null;
  // Fixed candidate rules are evaluated on disjoint completed target windows.
  const oldest = Math.max(LOOKBACK, bars.length - steps * (MAX_REPLAY * 3 + 1) - 1);
  for (let anchor = bars.length - steps - 1; anchor >= oldest && samples < MAX_REPLAY; anchor--) {
    const origin = bars[anchor].time + MINUTE;
    if (origin % (steps * MINUTE)) continue;
    if (!observations.has(anchor)) observations.set(anchor, replayObservation(bars, logs, profiles, anchor, policy));
    const observation = observations.get(anchor);
    if (!observation) continue;
    const { estimate, actual } = observation;
    samples++;
    error += Math.abs(estimate - actual);
    baselineError += Math.abs(actual);
    if (Math.sign(estimate) === Math.sign(actual)) correct++;
    updatedAt ??= bars[anchor + steps].time + MINUTE;
  }
  for (const anchor of observations.keys()) if (anchor < oldest) observations.delete(anchor);
  const meanAbsoluteErrorPct = samples ? error / samples : null;
  const baselineMeanAbsoluteErrorPct = samples ? baselineError / samples : null;
  return {
    samples, meanAbsoluteErrorPct, baselineMeanAbsoluteErrorPct,
    directionAccuracy: samples ? correct / samples : null,
    updatedAt,
    qualified: samples >= minReplay && baselineMeanAbsoluteErrorPct > 0 &&
      meanAbsoluteErrorPct <= baselineMeanAbsoluteErrorPct * 0.97,
  };
}

function prepare(bars, source, demo, prior) {
  const logs = bars.map(bar => Math.log(bar.close));
  const profiles = profilesOf(bars, logs);
  const anchor = bars.length - 1;
  const regime = volatilityRegime(profiles, anchor);
  const byHorizon = Object.entries(HORIZONS).map(([window, policy]) => {
    const block = Math.floor(((bars.at(-1)?.time ?? 0) + MINUTE) / (policy.steps * MINUTE));
    const previous = prior?.byHorizon.find(([key]) => key === window)?.[1];
    const observations = previous?.observations ?? new Map();
    const calibration = previous?.block === block ? previous.calibration : replayCalibration(bars, logs, profiles, policy, observations);
    const matches = matchPatterns(bars, profiles, anchor, policy.steps);
    const distributions = Array.from({ length: policy.steps }, (_, index) => matchDistribution(matches, logs, index + 1));
    return [window, { policy, block, calibration, observations, matches: matches.length, distributions }];
  });
  return { source, demo, bars, regime, byHorizon };
}

function qualifiesLive(quality, wanted) {
  return positive(quality?.samples) && Number.isFinite(quality.meanAbsoluteErrorPct) &&
    Number.isFinite(quality.baselineMeanAbsoluteErrorPct) &&
    quality.meanAbsoluteErrorPct < quality.baselineMeanAbsoluteErrorPct &&
    Array.isArray(quality.approvedDirections) && quality.approvedDirections.includes(wanted);
}

function makeForecast({ prepared, price, start, usableCandles, live, mode, item, quality }) {
  const { regime: { volatility, shrink, buffer } } = prepared;
  const { policy: { steps, minMatches, floorPct }, calibration, matches, distributions } = item;
  const volatilityPct = returnPct(volatility * Math.sqrt(steps));
  const thresholdPct = Math.max(floorPct, volatilityPct * 1.2) * buffer;
  const projected = usableCandles && calibration.qualified && matches >= minMatches;
  const points = [{ time: start, price, low: price, high: price }];
  distributions.forEach(({ median, low, high }, index) => {
    const offset = index + 1;
    const center = projected ? median * shrink : 0;
    const minimumWidth = volatility * Math.sqrt(offset) * buffer * (projected ? 0.65 : 1);
    const lowerWidth = Math.max(minimumWidth, median - low);
    const upperWidth = Math.max(minimumWidth, high - median);
    points.push({
      time: start + offset * MINUTE,
      price: price * Math.exp(center),
      low: price * Math.exp(center - lowerWidth),
      high: price * Math.exp(center + upperWidth),
    });
  });

  const { price: target, low, high } = points.at(-1);
  const movePct = (target / price - 1) * 100;
  const agreement = projected ? distributions.at(-1).agreement : 0;
  const wanted = direction(movePct);
  let candidateSignal = 'NO SIGNAL';
  let signal = 'NO SIGNAL';
  let reason;
  if (mode !== 'live') reason = mode === 'demo' ? 'Short-horizon signals require live market data.' : 'The short-horizon market feed is unavailable.';
  else if (!live || !usableCandles) reason = 'A fresh quote and recent closed one-minute candles are required.';
  else if (!calibration.qualified) reason = 'The replay has yet to show an advantage over a flat forecast.';
  else if (matches < minMatches) reason = 'Too few distinct historical patterns matched.';
  else if (Math.abs(movePct) < thresholdPct) reason = 'Projected move is below the volatility-adjusted threshold.';
  else if (agreement < 0.74 || (low <= price && high >= price)) reason = 'Matched scenarios do not support a clear directional signal.';
  else {
    candidateSignal = wanted;
    if (qualifiesLive(quality, wanted)) {
      signal = wanted;
      reason = 'A large projected move cleared the historical and live confirmation checks.';
    } else {
      reason = 'Waiting for independently settled live results in this direction.';
    }
  }
  return { points, movePct, thresholdPct, signal, candidateSignal, agreement, matches, low, high, target, volatilityPct, reason };
}

export function createShortForecaster() {
  let prepared;
  return function forecastShort({
    minuteCandles = [], price, quoteAt, mode = 'demo', now = Math.floor(Date.now() / 1000),
    source = 'default', quality = {},
  } = {}) {
    const hasQuoteTime = Number.isSafeInteger(quoteAt) && quoteAt > 0 && quoteAt <= now;
    const bars = closedBars(minuteCandles, hasQuoteTime ? quoteAt : now);
    const latest = bars.at(-1);
    const spot = positive(price) ? price : latest?.close;
    const start = hasQuoteTime ? quoteAt : latest ? latest.time + MINUTE : now;
    const demo = mode === 'demo';
    const appended = prepared?.source === source && prepared.demo === demo && beginsWithBars(prepared.bars, bars);
    if (!appended || prepared.bars.length !== bars.length) {
      prepared = prepare(bars, source, demo, appended ? prepared : undefined);
    }
    const calibration = Object.fromEntries(prepared.byHorizon.map(([window, item]) => [window, item.calibration]));
    if (!positive(spot)) return { forecast: {}, calibration, historyBars: bars.length };
    const live = mode === 'live' && hasQuoteTime && positive(price) && now - quoteAt <= MAX_QUOTE_AGE;
    const usableCandles = (live || demo) && latest && start - (latest.time + MINUTE) < 2 * MINUTE;
    const forecast = Object.fromEntries(prepared.byHorizon.map(([window, item]) => [window, makeForecast({
      prepared, price: spot, start, usableCandles, live, mode, item, quality: quality?.[window],
    })]));
    return { forecast, calibration, historyBars: bars.length };
  };
}
