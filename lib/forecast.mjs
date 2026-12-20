const BAR_SECONDS = 300;
const HISTORY_LIMIT = 9_000;
const LOOKBACK = 18;
const MIN_MATCHES = 6;
const MAX_MATCHES = 24;
const MAX_REPLAY = 48;
const SELECT_REPLAY = 24;
const MIN_SELECTION = 8;
const RECENCY_WINDOW = 10 * 86400;
export const GHOST_MODEL_VERSION = 'ghost-momentum-v3';
const HORIZONS = {
  '1h': { steps: 12, minReplay: 24, trendHalfLife: 4 },
  '2h': { steps: 24, minReplay: 20, trendHalfLife: 6 },
  '4h': { steps: 48, minReplay: 16, trendHalfLife: 10 },
  '8h': { steps: 96, minReplay: 12, trendHalfLife: 14 },
};
const SHAPE_STEPS = [2, 5, 9, LOOKBACK];
const TREND_WEIGHTS = [0, 0.35, 0.65];
const MOMENTUM_WEIGHTS = [0, 0.35, 0.7];
const METHOD_NAMES = ['historical-patterns', 'patterns-and-trend', 'trend-led-patterns'];
const RECENT_TREND_WEIGHTS = Array.from({ length: 12 }, (_, lag) => Math.exp(-lag / 4));
const TREND_TOTAL_WEIGHT = RECENT_TREND_WEIGHTS.reduce((sum, weight) => sum + weight, 0);

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const returnPct = change => Math.expm1(change) * 100;
const positive = value => Number.isFinite(value) && value > 0;

function normalizeHistory(candles, now) {
  const unique = new Map();
  let latestTime = 0;
  for (const candle of candles) {
    if (!Number.isSafeInteger(candle?.time) || candle.time % BAR_SECONDS || candle.time > now || !positive(candle.close)) continue;
    latestTime = Math.max(latestTime, candle.time);
    if (candle.time + BAR_SECONDS <= now) unique.set(candle.time, candle);
  }
  const bars = [...unique.values()].sort((a, b) => a.time - b.time).slice(-HISTORY_LIMIT);
  return { bars, latestTime };
}

function beginsWithBars(left, right) {
  return left.length <= right.length && left.every((bar, index) => {
    const other = right[index];
    return bar.time === other.time && bar.close === other.close && bar.high === other.high &&
      bar.low === other.low && bar.volume === other.volume;
  });
}

function contiguous(bars, first, last) {
  return first >= 0 && last < bars.length && bars[last].time - bars[first].time === (last - first) * BAR_SECONDS;
}

function volumeMomentum(bars, prices, index, volatility, averageVolume) {
  if (!(averageVolume > 0)) return null;
  let fast = 0;
  let slow = 0;
  let fastVolume = 0;
  let slowVolume = 0;
  for (let lag = 0; lag < 12; lag++) {
    const position = index - lag;
    if (!positive(bars[position].volume)) continue;
    const weight = clamp(bars[position].volume / averageVolume, 0.25, 4);
    const change = clamp((prices[position] - prices[position - 1]) / volatility, -2.5, 2.5);
    if (lag < 4) {
      fast += change * weight;
      fastVolume += weight;
    } else {
      slow += change * weight;
      slowVolume += weight;
    }
  }
  if (!(fastVolume > 0 && slowVolume > 0)) return null;
  const pressure = fast / fastVolume;
  return { pressure, acceleration: pressure - slow / slowVolume };
}

function buildProfiles(bars, prices) {
  const variance = [0];
  const volume = [0];
  const range = [0];
  for (const [index, bar] of bars.entries()) {
    variance.push(variance[index] + (index ? (prices[index] - prices[index - 1]) ** 2 : 0));
    volume.push(volume[index] + (positive(bar.volume) ? bar.volume : 0));
    range.push(range[index] + (positive(bar.low) && positive(bar.high) ? Math.max(0, Math.log(bar.high / bar.low)) : 0));
  }
  return bars.map((_, index) => {
    const start = index - LOOKBACK;
    if (!contiguous(bars, start, index)) return null;
    const volatility = Math.max(0.00012, Math.sqrt((variance[index + 1] - variance[start + 1]) / LOOKBACK));
    const windowVolume = volume[index + 1] - volume[start + 1];
    const recentVolume = volume[index + 1] - volume[index - 3];
    const activity = windowVolume ? (recentVolume / 4) / (windowVolume / LOOKBACK) : 1;
    return {
      volatility,
      logVolatility: Math.log(volatility),
      shape: SHAPE_STEPS.map(steps => (prices[index] - prices[index - steps]) / (volatility * Math.sqrt(steps))),
      activity: Math.log(clamp(activity, 0.2, 5)),
      range: clamp((range[index + 1] - range[index - 3]) / (4 * volatility), 0, 8),
      momentum: volumeMomentum(bars, prices, index, volatility, windowVolume / LOOKBACK),
    };
  });
}

function findMatches(bars, profiles, anchor, steps, useMomentum = false) {
  const current = profiles[anchor];
  if (!current || (useMomentum && !current.momentum)) return [];
  const candidates = [];
  // The matched chart and its completed outcome must end before the query chart begins.
  for (let index = LOOKBACK; index + steps < anchor - LOOKBACK; index++) {
    const profile = profiles[index];
    if (!profile || (useMomentum && !profile.momentum) || !contiguous(bars, index, index + steps)) continue;
    let shapeError = 0;
    for (let feature = 0; feature < SHAPE_STEPS.length; feature++) {
      shapeError += (profile.shape[feature] - current.shape[feature]) ** 2;
    }
    const distance = shapeError / SHAPE_STEPS.length + 0.32 * (profile.logVolatility - current.logVolatility) ** 2 +
      0.16 * (profile.activity - current.activity) ** 2 + 0.04 * (profile.range - current.range) ** 2;
    if (distance > 5.29) continue;
    const momentumError = useMomentum ? 0.30 * (profile.momentum.pressure - current.momentum.pressure) ** 2 +
      0.20 * (profile.momentum.acceleration - current.momentum.acceleration) ** 2 +
      0.12 * (profile.activity - current.activity) ** 2 : 0;
    const age = (bars[anchor].time - bars[index].time) / RECENCY_WINDOW;
    candidates.push({ index, rank: distance + momentumError + 0.12 * age });
  }

  candidates.sort((a, b) => a.rank - b.rank);
  const matches = [];
  const spacing = Math.max(LOOKBACK, steps);
  for (const candidate of candidates) {
    if (matches.some(match => Math.abs(candidate.index - match.index) < spacing)) continue;
    matches.push({
      index: candidate.index,
      weight: Math.exp(-candidate.rank / 1.6),
      scale: clamp((current.volatility / profiles[candidate.index].volatility) ** 0.6, 0.55, 1.65),
    });
    if (matches.length === MAX_MATCHES) break;
  }
  return matches;
}

function outcomesAt(matches, prices, offset) {
  return matches.map(({ index, weight, scale }) => ({
    value: clamp((prices[index + offset] - prices[index]) * scale, -0.35, 0.35),
    weight,
  })).sort((a, b) => a.value - b.value);
}

function percentile(outcomes, fraction, totalWeight) {
  let cumulative = 0;
  for (const { value, weight } of outcomes) {
    cumulative += weight;
    if (cumulative >= totalWeight * fraction) return value;
  }
  return outcomes.at(-1)?.value ?? 0;
}

function summarizeOutcomes(outcomes, totalWeight) {
  const low = percentile(outcomes, 0.2, totalWeight);
  const median = percentile(outcomes, 0.5, totalWeight);
  const high = percentile(outcomes, 0.8, totalWeight);
  // The weighted middle of the trajectories preserves their shape while limiting outlier moves.
  const bounded = outcomes.reduce((sum, outcome) => sum + clamp(outcome.value, low, high) * outcome.weight, 0);
  const center = totalWeight ? (median + bounded / totalWeight) / 2 : 0;
  return { center, low, high, outcomes };
}

const matchWeight = matches => matches.reduce((sum, match) => sum + match.weight, 0);

function matchedPaths(bars, profiles, prices, anchor, steps) {
  const matches = findMatches(bars, profiles, anchor, steps);
  const totalWeight = matchWeight(matches);
  const distributions = Array.from({ length: steps }, (_, index) => (
    summarizeOutcomes(outcomesAt(matches, prices, index + 1), totalWeight)
  ));
  const momentumMatches = findMatches(bars, profiles, anchor, steps, true);
  let momentumCenters = null;
  if (momentumMatches.length >= MIN_MATCHES) {
    const weight = matchWeight(momentumMatches);
    const nearest = momentumMatches.slice(0, 8);
    const nearestWeight = matchWeight(nearest);
    const centers = [];
    const detail = [];
    for (let offset = 1; offset <= steps; offset++) {
      const { center } = summarizeOutcomes(outcomesAt(momentumMatches, prices, offset), weight);
      const nearestCenter = summarizeOutcomes(outcomesAt(nearest, prices, offset), nearestWeight).center;
      centers.push(center);
      detail.push(nearestCenter - center);
    }
    const finalDetail = detail.at(-1);
    momentumCenters = centers.map((center, index) => {
      const offset = index + 1;
      // Isolate supported intra-horizon moves from the closest analogs while keeping the cohort's endpoint.
      const bound = profiles[anchor].volatility * Math.sqrt(Math.min(offset, steps - offset));
      return center + 0.5 * clamp(detail[index] - finalDetail * offset / steps, -bound, bound);
    });
  }
  return { matches: matches.length, totalWeight, distributions, momentumCenters };
}

function marketRisk(profiles, anchor) {
  const volatility = profiles[anchor]?.volatility ?? 0.0008;
  const recent = profiles.slice(Math.max(0, anchor - 145), Math.max(0, anchor - LOOKBACK))
    .flatMap(profile => profile ? [profile.volatility] : []).sort((a, b) => a - b);
  const regime = recent.length ? volatility / recent[Math.floor(recent.length / 2)] : 1;
  const stress = clamp(regime - 1.25, 0, 2);
  return { volatility, multiplier: 0.65 * (1 - 0.25 * stress), buffer: 1 + 0.3 * stress };
}

function recentDrift(prices, anchor, volatility) {
  let signed = 0;
  let absolute = 0;
  const limit = 2.5 * volatility;
  for (const [lag, weight] of RECENT_TREND_WEIGHTS.entries()) {
    const change = clamp(prices[anchor - lag] - prices[anchor - lag - 1], -limit, limit);
    signed += weight * change;
    absolute += weight * Math.abs(change);
  }
  const coherence = absolute > 0 ? Math.abs(signed) / absolute : 0;
  const slow = clamp((prices[anchor] - prices[anchor - LOOKBACK]) / LOOKBACK, -limit, limit);
  return (0.8 * signed / TREND_TOTAL_WEIGHT + 0.2 * slow) * (0.55 + 0.45 * coherence);
}

function trendAt(drift, offset, halfLife) {
  const damping = 2 ** (-1 / halfLife);
  return drift * damping * (1 - damping ** offset) / (1 - damping);
}

function blend(pattern, trend, trendWeight) {
  return pattern * (1 - trendWeight) + trend * trendWeight;
}

function supportedDrift(profiles, anchor, drift, volatility) {
  const momentum = profiles[anchor]?.momentum;
  return momentum ? blend(drift, momentum.pressure * volatility, 0.25) : drift;
}

function replayObservation(bars, profiles, prices, index, { steps, trendHalfLife }) {
  const anchor = index - steps;
  if (!contiguous(bars, anchor, index)) return null;
  const { matches, distributions, momentumCenters } = matchedPaths(bars, profiles, prices, anchor, steps);
  if (matches < MIN_MATCHES) return null;
  const risk = marketRisk(profiles, anchor);
  const drift = recentDrift(prices, anchor, risk.volatility);
  const momentumDrift = supportedDrift(profiles, anchor, drift, risk.volatility);
  const reference = TREND_WEIGHTS.map(trendWeight => distributions.map(({ center }, offset) => (
    blend(center, trendAt(drift, offset + 1, trendHalfLife), trendWeight) * risk.multiplier
  )));
  const momentum = momentumCenters ? TREND_WEIGHTS.map(trendWeight => momentumCenters.map((center, offset) => (
    blend(center, trendAt(momentumDrift, offset + 1, trendHalfLife), trendWeight) * risk.multiplier
  ))) : reference;
  const actualPath = Array.from({ length: steps }, (_, offset) => returnPct(prices[anchor + offset + 1] - prices[anchor]));
  return {
    reference, momentum, actualPath, candidates: reference.map(path => path.at(-1)),
    actual: actualPath.at(-1), resolvedAt: bars[index].time + BAR_SECONDS,
  };
}

function selectModel(past) {
  if (past.length < MIN_SELECTION) return { index: 1, scale: 0.85, samples: past.length };
  const errors = TREND_WEIGHTS.map((_, index) => past.reduce((sum, { candidates, actual }) =>
    sum + Math.abs(returnPct(candidates[index]) - actual), 0));
  const flat = past.reduce((sum, { actual }) => sum + Math.abs(actual), 0);
  const favored = errors.indexOf(Math.min(...errors));
  // Stay with the balanced model when the measured differences are small.
  const index = errors[favored] + flat * 0.01 < errors[1] ? favored : 1;
  const scale = flat > 0 && errors[index] <= flat * 0.97
    ? 1 : 0.85 * (flat > 0 ? clamp(flat / Math.max(flat, errors[index]), 0.4, 1) : 1);
  return { index, scale, samples: past.length };
}

function scorePath(observation, selection, momentumWeight) {
  const reference = observation.reference[selection.index];
  const momentum = observation.momentum[selection.index];
  const actual = observation.actualPath;
  const final = actual.length - 1;
  let pathError = 0;
  let flatPathError = 0;
  let endpoint = 0;
  for (let offset = 0; offset <= final; offset++) {
    const estimate = returnPct(blend(reference[offset], momentum[offset], momentumWeight) * selection.scale);
    const error = Math.abs(estimate - actual[offset]);
    if (offset === final) {
      endpoint = estimate;
    } else {
      pathError += error;
      flatPathError += Math.abs(actual[offset]);
    }
  }
  return { endpoint, endpointError: Math.abs(endpoint - observation.actual), pathError: pathError / final, flatPathError: flatPathError / final };
}

function selectPath(past) {
  const selection = selectModel(past);
  if (past.length < MIN_SELECTION) return { ...selection, momentumWeight: 0 };
  const comparisons = MOMENTUM_WEIGHTS.map(weight => past.reduce((totals, observation) => {
    const score = scorePath(observation, selection, weight);
    return { endpoint: totals.endpoint + score.endpointError, path: totals.path + score.pathError };
  }, { endpoint: 0, path: 0 }));
  const baseline = comparisons[0];
  let winner = 0;
  for (let index = 1; index < comparisons.length; index++) {
    const candidate = comparisons[index];
    // Demand a path improvement without giving back meaningful accuracy at the endpoint.
    if (candidate.path < comparisons[winner].path * 0.995 && candidate.endpoint <= baseline.endpoint * 1.01) winner = index;
  }
  return { ...selection, momentumWeight: MOMENTUM_WEIGHTS[winner] };
}

function methodLabel(selection, momentumWeight = selection.momentumWeight) {
  const reference = METHOD_NAMES[selection.index];
  return momentumWeight ? `volume-momentum-${reference}` : reference;
}

function calibrate(bars, profiles, prices, policy, observations) {
  const { steps, minReplay } = policy;
  const interval = steps * BAR_SECONDS;
  const replay = [];
  const sampleLimit = MAX_REPLAY + SELECT_REPLAY;
  // Origins are spaced a full horizon apart so their realized outcomes do not overlap.
  const oldest = Math.max(steps + LOOKBACK, bars.length - steps * sampleLimit * 3 - 1);
  for (let index = bars.length - 1; index >= oldest && replay.length < sampleLimit; index--) {
    const resolvedAt = bars[index].time + BAR_SECONDS;
    if (resolvedAt % interval) continue;
    if (!observations.has(index)) observations.set(index, replayObservation(bars, profiles, prices, index, policy));
    const observation = observations.get(index);
    if (observation) replay.push(observation);
  }
  for (const index of observations.keys()) if (index < oldest) observations.delete(index);
  replay.reverse();

  const firstScore = Math.max(0, replay.length - MAX_REPLAY);
  const samples = replay.length - firstScore;
  let correct = 0;
  let error = 0;
  let baselineError = 0;
  let patternError = 0;
  let pathError = 0;
  let flatPathError = 0;
  let referencePathError = 0;
  for (let index = firstScore; index < replay.length; index++) {
    const observation = replay[index];
    const { candidates, actual } = observation;
    // Each scored forecast makes its selection using only earlier realized outcomes.
    const selected = selectPath(replay.slice(Math.max(0, index - SELECT_REPLAY), index));
    const score = scorePath(observation, selected, selected.momentumWeight);
    error += score.endpointError;
    baselineError += Math.abs(actual);
    patternError += Math.abs(returnPct(candidates[0]) - actual);
    pathError += score.pathError;
    flatPathError += score.flatPathError;
    referencePathError += selected.momentumWeight ? scorePath(observation, selected, 0).pathError : score.pathError;
    if (Math.sign(score.endpoint) === Math.sign(actual)) correct++;
  }
  const qualified = samples >= minReplay && baselineError > 0 && error <= baselineError * 0.97;
  const selection = selectPath(replay.slice(-SELECT_REPLAY));
  return {
    selection,
    calibration: {
      samples,
      directionAccuracy: samples ? correct / samples : null,
      meanAbsoluteErrorPct: samples ? error / samples : null,
      baselineMeanAbsoluteErrorPct: samples ? baselineError / samples : null,
      patternMeanAbsoluteErrorPct: samples ? patternError / samples : null,
      pathMeanAbsoluteErrorPct: samples ? pathError / samples : null,
      pathBaselineMeanAbsoluteErrorPct: samples ? flatPathError / samples : null,
      pathReferenceMeanAbsoluteErrorPct: samples ? referencePathError / samples : null,
      qualified,
      updatedAt: replay.at(-1)?.resolvedAt ?? null,
      method: methodLabel(selection),
      trendWeight: TREND_WEIGHTS[selection.index],
      momentumWeight: selection.momentumWeight,
      selectionSamples: selection.samples,
    },
  };
}

function prepare(bars, prior) {
  const prices = bars.map(bar => Math.log(bar.close));
  const profiles = buildProfiles(bars, prices);
  const last = bars.at(-1)?.time ?? 0;
  const anchor = bars.length - 1;
  const risk = marketRisk(profiles, anchor);
  const drift = profiles[anchor] ? recentDrift(prices, anchor, risk.volatility) : 0;
  const momentumDrift = supportedDrift(profiles, anchor, drift, risk.volatility);
  const horizons = Object.entries(HORIZONS).map(([horizon, policy]) => {
    const block = Math.floor((last + BAR_SECONDS) / (policy.steps * BAR_SECONDS));
    const priorHorizon = prior?.horizons[horizon];
    const observations = priorHorizon?.observations ?? new Map();
    const sameReplay = priorHorizon?.block === block;
    const comparison = sameReplay ? priorHorizon.comparison : calibrate(bars, profiles, prices, policy, observations);
    const paths = matchedPaths(bars, profiles, prices, anchor, policy.steps);
    return [horizon, { block, policy, comparison, observations, ...paths }];
  });
  return { bars, risk, drift, momentumDrift, horizons: Object.fromEntries(horizons) };
}

function forecastHorizon({ analysis, item, startTime, price, sentiment, mode }) {
  const { volatility, multiplier, buffer } = analysis.risk;
  const { policy: { steps, trendHalfLife }, comparison: { selection, calibration }, matches, distributions, momentumCenters, totalWeight } = item;
  const volatilityPct = returnPct(volatility * Math.sqrt(steps));
  const thresholdPct = Math.max(0.55 * Math.sqrt(steps / 12), 1.1 * volatilityPct) * buffer;
  const hasPatterns = matches >= MIN_MATCHES;
  const pathMode = hasPatterns ? (calibration.qualified ? 'historical' : 'limited') : 'flat';
  const weight = hasPatterns ? selection.scale : 0;
  const trendWeight = TREND_WEIGHTS[selection.index];
  const momentumWeight = hasPatterns && momentumCenters ? selection.momentumWeight : 0;
  const sentimentShift = hasPatterns && calibration.qualified ? sentiment * Math.min(0.0006, volatilityPct * 0.0008) : 0;
  const points = [{ time: startTime, price, low: price, high: price }];
  let agreement = 0;

  for (const [index, distribution] of distributions.entries()) {
    const offset = index + 1;
    const { center, low, high, outcomes } = distribution;
    const trend = trendAt(analysis.drift, offset, trendHalfLife);
    const reference = blend(center, trend, trendWeight);
    const momentum = momentumCenters ? blend(momentumCenters[index], trendAt(analysis.momentumDrift, offset, trendHalfLife), trendWeight) : reference;
    const estimate = blend(reference, momentum, momentumWeight) * multiplier * weight + sentimentShift * offset / steps;
    const floor = volatility * Math.sqrt(offset) * buffer * (pathMode === 'historical' ? 0.65 : 1);
    const rangeLow = Math.min(estimate - Math.max(floor, center - low), low * multiplier);
    const rangeHigh = Math.max(estimate + Math.max(floor, high - center), high * multiplier);
    points.push({
      time: startTime + offset * BAR_SECONDS,
      price: price * Math.exp(estimate),
      low: price * Math.exp(rangeLow),
      high: price * Math.exp(rangeHigh),
    });
    if (offset === steps && estimate !== 0 && totalWeight) {
      agreement = outcomes.reduce((sum, item) => Math.sign(item.value) === Math.sign(estimate) ? sum + item.weight : sum, 0) / totalWeight;
    }
  }

  const { price: target, low, high } = points.at(-1);
  const movePct = (target / price - 1) * 100;
  let signal = 'NO SIGNAL';
  let reason;
  if (mode === 'demo') reason = 'Market signals require a live price feed.';
  else if (mode !== 'live') reason = 'The market feed is stale.';
  else if (matches < MIN_MATCHES) reason = 'Too few distinct historical patterns matched.';
  else if (!calibration.qualified) reason = 'Historical replay has not improved enough on an unchanged-price baseline.';
  else if (Math.abs(movePct) < thresholdPct) reason = 'Projected move is below the volatility-adjusted threshold.';
  else if (agreement < 0.72 || (low <= price && high >= price)) reason = 'Matched scenarios do not support a clear directional signal.';
  else {
    signal = movePct > 0 ? 'LONG' : 'SHORT';
    reason = 'A large projected move cleared the historical signal checks.';
  }

  return {
    points, movePct, thresholdPct, signal, agreement, matches, low, high, target, volatilityPct, reason,
    pathMode, replayQualified: calibration.qualified, modelVersion: GHOST_MODEL_VERSION,
    method: hasPatterns ? methodLabel(selection, momentumWeight) : 'flat', momentumWeight,
  };
}

export function createForecaster() {
  const analyses = new Map();

  return function forecastMarket({
    candles = [], price, sentiment = 0, mode = 'demo', now = Math.floor(Date.now() / 1000), source = 'default',
    liveQuoteAt,
  } = {}) {
    const freshQuote = mode === 'live' && Number.isSafeInteger(liveQuoteAt) && liveQuoteAt > 0 &&
      liveQuoteAt <= now && now - liveQuoteAt <= 45;
    const closedAt = freshQuote ? liveQuoteAt : now;
    const { bars, latestTime } = normalizeHistory(candles, closedAt);
    const spot = positive(price) ? price : bars.at(-1)?.close;
    if (!positive(spot)) return { forecast: {}, model: null };
    const startTime = !freshQuote && latestTime ? latestTime : Math.floor(closedAt / BAR_SECONDS) * BAR_SECONDS;
    const marketMode = mode === 'live' && now - (bars.at(-1)?.time ?? 0) > 3 * BAR_SECONDS ? 'stale' : mode;
    const sentimentScore = Number.isFinite(sentiment) ? clamp(sentiment, -1, 1) : 0;
    const key = `${mode === 'demo' ? 'demo' : 'exchange'}:${source}`;
    let analysis = analyses.get(key);
    const appended = analysis && beginsWithBars(analysis.bars, bars);
    if (!appended || analysis.bars.length !== bars.length) {
      analysis = prepare(bars, appended ? analysis : undefined);
      analyses.set(key, analysis);
    }
    const calibration = {};
    const forecast = Object.fromEntries(Object.entries(analysis.horizons).map(([horizon, item]) => {
      const estimate = forecastHorizon({ analysis, item, startTime, price: spot, sentiment: sentimentScore, mode: marketMode });
      calibration[horizon] = {
        ...item.comparison.calibration, method: estimate.method, momentumWeight: estimate.momentumWeight,
        multiplier: analysis.risk.multiplier,
      };
      return [horizon, estimate];
    }));
    const metrics = Object.values(calibration);
    const settled = metrics.reduce((total, item) => total + item.samples, 0);
    return {
      forecast,
      model: {
        name: 'Adaptive momentum and pattern model',
        version: GHOST_MODEL_VERSION,
        settled,
        directionAccuracy: settled
          ? metrics.reduce((total, item) => total + item.samples * item.directionAccuracy, 0) / settled : null,
        updatedAt: Math.max(0, ...metrics.map(item => item.updatedAt ?? 0)) || null,
        historyBars: bars.length,
        calibration,
      },
    };
  };
}
