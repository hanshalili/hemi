import { aggregateCandles } from './chart-candles.js';
import { createMarketChart } from './chart.js';

const byId = id => document.getElementById(id);
const put = (id, value) => { byId(id).textContent = value; };
const chart = createMarketChart(byId('chart'));
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const groups = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const count = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const indexDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const trackingTime = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const trackingClock = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const windows = {
  '1h': { candles: 300, history: 14400, label: '1-hour' },
  '2h': { candles: 300, history: 21600, label: '2-hour' },
  '4h': { candles: 900, history: 36000, label: '4-hour' },
  '8h': { candles: 1800, history: 57600, label: '8-hour' },
};
const feedStates = { live: 'Live', stale: 'Stale', demo: 'Demo', offline: 'Offline' };
const sourceStates = { demo: 'Demo', stale: 'Stale', unconfigured: 'Needs access', unavailable: 'Offline' };
const trainingStates = {
  disabled: 'Paused', waiting: 'Waiting', training: 'Training', validating: 'Validating', trained: 'Evaluated',
  active: 'Active', error: 'Needs attention',
};
const windowButtons = [...document.querySelectorAll('[data-horizon]')];
const ghostViewButtons = [...document.querySelectorAll('[data-ghost-view]')];
const sourceCards = [...document.querySelectorAll('[data-source]')];
const navLinks = [...document.querySelectorAll('#navigation a')];
const money = value => Number.isFinite(value) ? dollars.format(value) : '—';
const percent = (value, digits = 0) => Number.isFinite(value) ? `${value.toFixed(digits)}%` : '—';
const signed = value => Number.isFinite(value) ? `${value >= .005 ? '+' : value <= -.005 ? '−' : ''}${Math.abs(value).toFixed(2)}%` : '—';
const sentimentLabel = value => !Number.isFinite(value) || Math.abs(value) < .045 ? 'Neutral' : value > 0 ? 'Bullish' : 'Bearish';
let horizon = '1h';
let ghostView = 'live';
let snapshot;
let loading = false;
let disconnected = false;

function tone(id, value, label) {
  const element = byId(id);
  element.textContent = label;
  element.classList.toggle('positive', value >= .005);
  element.classList.toggle('negative', value <= -.005);
}

// The likely range is centered on the starting price. Older saved tracks only have the scenario range.
function likelyRange(estimate) {
  const range = estimate?.range;
  if (range) return { low: range.low, high: range.high, label: `Likely range (${Math.round(range.coverage * 100)}%)` };
  return { low: estimate?.low, high: estimate?.high, label: 'Scenario range' };
}

function rangeLabel(estimate) {
  const { low, high } = likelyRange(estimate);
  return Number.isFinite(low) && Number.isFinite(high) ? `${money(low)} – ${money(high)}` : '—';
}

function renderFeed() {
  const market = snapshot?.market;
  const state = disconnected ? 'offline' : market?.mode;
  byId('feed-status').dataset.mode = state ?? 'connecting';
  put('feed-label', feedStates[state] ?? 'Connecting');
  put('market-source', market?.label ?? 'Waiting for exchange data');
}

function renderComparison(track, view, market) {
  byId('ghost-comparison').hidden = !track;
  byId('ghost-actual-key').hidden = !track;
  byId('ghost-live-quote-key').hidden = !track?.live || disconnected;
  byId('ghost-flat-key').hidden = !track;
  if (!track) {
    if (view === 'live' && market.mode !== 'demo' && Number.isSafeInteger(market.quoteAt) && market.quoteAt > 0) {
      const quoteTime = new Date(market.quoteAt * 1000).toISOString().slice(11, 19);
      const label = market.mode === 'live' && !disconnected ? 'Exchange quote' : 'Last exchange quote';
      put('ghost-tracking-status', `${label} · ${quoteTime} UTC`);
    } else {
      put('ghost-tracking-status', market.mode === 'demo'
        ? view === 'live' ? 'Demo forecast' : 'Tracking requires live prices'
        : view === 'live' ? 'Waiting for a live exchange quote' : 'Waiting to pin a live forecast');
    }
    return;
  }
  const { score } = track;
  const pin = trackingTime.format(track.quoteAt * 1000);
  const sameDay = Math.floor(track.quoteAt / 86400) === Math.floor(track.endTime / 86400);
  const end = (sameDay ? trackingClock : trackingTime).format(track.endTime * 1000);
  const state = disconnected ? 'Feed offline' : track.status === 'incomplete' ? 'Missing closes'
    : track.status === 'completed' ? 'Completed' : `Ends ${end} UTC`;
  put('ghost-tracking-status', `Pinned ${pin} UTC · ${state}`);
  put('ghost-comp-samples', `${score.samples} / ${score.total}`);
  put('ghost-comp-turns', score.turnWindows ? `${score.turnsMatched} / ${score.turnsObserved}` : '—');
  put('ghost-comp-turn-note', score.turnWindows ? `${score.turnsPredicted} predicted · 15m legs` : '15-minute reversals');
  put('ghost-comp-path', score.samples ? `${money(score.ghostMae)} / ${money(score.flatMae)}` : '—');
  const closer = { ghost: 'Ghost closer', flat: 'Flat closer', tie: 'Tie' };
  const pathResult = closer[score.winner];
  put('ghost-comp-path-result', pathResult
    ? `Ghost / flat · ${pathResult}${track.status === 'tracking' ? ' so far' : ''}`
    : 'Ghost / flat');
  const endpoint = score.endpoint;
  put('ghost-comp-close', endpoint ? `${money(endpoint.ghostError)} / ${money(endpoint.flatError)}` : '—');
  put('ghost-comp-close-result', endpoint ? `Ghost / flat · ${closer[endpoint.winner]}`
    : track.status === 'incomplete' ? 'Final close missing' : 'Awaiting final close');
}

function rangeText(metric, format) {
  return Number.isFinite(metric?.lowerPct) && Number.isFinite(metric?.upperPct)
    ? `${format(metric.lowerPct)} to ${format(metric.upperPct)}` : '';
}

function replayError(estimate) {
  if (!estimate?.samples || !Number.isFinite(estimate.maePct) || !Number.isFinite(estimate.baselineMaePct)) return 'Awaiting replay';
  return `${estimate.maePct.toFixed(3)} / ${estimate.baselineMaePct.toFixed(3)} pp · ${estimate.samples} windows`;
}

function renderHourOutcome(id, result, format) {
  byId(id).hidden = !result;
  if (!result) return;
  const baseline = Number.isFinite(result.baselineErrorPct) ? ` / ${result.baselineErrorPct.toFixed(2)}` : '';
  put(id, `Actual ${format(result.actualPct)} · ${result.errorPct.toFixed(2)}${baseline} pp error`);
}

function renderHourOutlook({ market, forecast, model }, track, view) {
  const pinned = track?.forecast?.nextHour;
  const estimate = view === 'latest' || pinned ? track?.forecast : forecast['1h'];
  const outlook = estimate?.nextHour;
  const visible = horizon === '1h' && (view !== 'latest' || Boolean(outlook));
  byId('hour-outlook').hidden = !visible;
  if (!visible) return false;

  const endTime = estimate?.points.at(-1)?.time;
  const prefix = pinned ? 'Pinned' : disconnected || market.mode !== 'live' ? 'Last reading' : 'Live forecast';
  const end = Number.isFinite(endTime) ? ` · ${trackingClock.format(endTime * 1000)} UTC close` : '';
  put('hour-origin', outlook ? `${prefix}${end}` : 'Awaiting a fresh completed candle');
  put('hour-price-label', likelyRange(estimate).label);
  put('hour-price', rangeLabel(estimate));
  put('hour-price-range', estimate ? `Ghost target ${money(estimate.target)}` : '');

  const momentum = outlook?.momentum;
  const movement = { up: 'Rising', down: 'Falling', mixed: 'Unclear' }[momentum?.direction];
  tone('hour-momentum', momentum?.direction === 'mixed' ? 0 : momentum?.returnPct,
    Number.isFinite(momentum?.returnPct) ? `${signed(momentum.returnPct)}${movement ? ` · ${movement}` : ''}` : '—');
  put('hour-momentum-range', rangeText(momentum, signed));
  put('hour-volatility', percent(outlook?.volatility?.pct, 2));
  put('hour-volatility-range', rangeText(outlook?.volatility, value => percent(value, 2)));
  renderHourOutcome('hour-momentum-actual', pinned ? track.score?.nextHour?.momentum : null, signed);
  renderHourOutcome('hour-volatility-actual', pinned ? track.score?.nextHour?.volatility : null, value => percent(value, 2));

  const priceReplay = pinned ? null : model?.calibration?.['1h'];
  byId('hour-replay').hidden = !outlook && !priceReplay?.samples;
  byId('hour-price-replay').parentElement.hidden = !priceReplay?.samples;
  put('hour-price-replay', replayError(priceReplay ? {
    samples: priceReplay.samples, maePct: priceReplay.meanAbsoluteErrorPct,
    baselineMaePct: priceReplay.baselineMeanAbsoluteErrorPct,
  } : null));
  put('hour-momentum-replay', replayError(momentum?.replay));
  put('hour-volatility-replay', replayError(outlook?.volatility?.replay));
  return Boolean(estimate && estimate === (track?.forecast ?? forecast[horizon]));
}

function renderMarket({ market, forecast }, track) {
  const window = windows[horizon];
  const estimate = track?.forecast ?? forecast[horizon];
  const range = estimate?.range;
  const points = (estimate?.points ?? []).map((point, index) => range
    ? { ...point, low: range.points[index].low, high: range.points[index].high } : point);
  const quoteAt = track?.quoteAt ?? market.quoteAt;
  const newestMarketCandle = market.candles.at(-1);
  const awaitingCurrentCandle = newestMarketCandle && newestMarketCandle.time + 300 <= quoteAt;
  const history = track?.history ?? (awaitingCurrentCandle ? market.candles.slice(0, -1) : market.candles);
  put('price', money(market.price));
  tone('price-change', market.changePct, `${signed(market.changePct)} 24h`);
  put('volume', Number.isFinite(market.volume) ? `${groups.format(market.volume)} BTC` : '—');
  put('candle-size', `${window.candles / 60}m candles`);
  const chartSummary = `${market.label} Bitcoin price ${money(market.price)}. ${window.candles / 60}-minute candles. Historical times in UTC.`;
  const comparisonLabel = track ? ` The forecast is pinned at ${money(track.startPrice)}. Ghost and actual use the same timestamps and right-hand price scale. ${track.score.samples} of ${track.score.total} five-minute closes matched.` : '';
  chart.update({
    candles: aggregateCandles(history, window.candles, quoteAt, track ? undefined : market.price),
    points,
    banded: Boolean(range),
    price: track?.startPrice ?? market.price,
    quoteAt,
    candleSeconds: window.candles,
    historySeconds: window.history,
    comparison: track ? { id: track.id, quoteAt, actual: track.actual, live: disconnected ? null : track.live } : null,
  });
  byId('ghost-scale-key').hidden = points.length < 2;
  byId('range-key').hidden = !range;
  byId('forecast-momentum').hidden = points.length < 3;
  if (points.length > 1) {
    const prices = points.map(point => point.price);
    put('chart-summary', `${chartSummary} The ${window.label} forecast uses a separate right-hand price scale. Its five-minute estimates span ${money(Math.min(...prices))} to ${money(Math.max(...prices))} and end at ${money(prices.at(-1))}.${comparisonLabel}`);
    const midpoint = prices[Math.floor((prices.length - 1) / 2)];
    const early = (midpoint / prices[0] - 1) * 100;
    const late = (prices.at(-1) / midpoint - 1) * 100;
    tone('momentum-early', early, signed(early));
    tone('momentum-late', late, signed(late));
  } else {
    put('chart-summary', chartSummary);
  }
}

function renderForecast({ forecast, market }, track, summarizesTarget) {
  const estimate = track?.forecast ?? forecast[horizon];
  put('forecast-horizon', horizon);
  byId('forecast-target-metric').hidden = summarizesTarget;
  byId('forecast-range-metric').hidden = summarizesTarget;
  byId('signal-context').hidden = !track;
  const signal = disconnected && !track ? 'NO SIGNAL' : estimate?.signal ?? '—';
  put('signal', signal);
  byId('signal-box').dataset.direction = signal.toLowerCase();
  const confirmation = Number.isFinite(estimate?.llm?.movePct) ? ` Model estimate ${signed(estimate.llm.movePct)}.` : '';
  put('signal-reason', disconnected && !track ? 'Connection lost. Showing the last estimate.'
    : estimate ? (estimate.reason ?? '') + confirmation : 'Waiting for price history.');
  put('forecast-evidence', (estimate?.range ? 'Ghost path: ' : '') + (!track && (disconnected || market.mode === 'stale') ? 'Last estimate'
    : estimate?.pathMode === 'historical' ? 'Historical edge in replay'
    : estimate?.pathMode === 'limited' ? 'Best guess · Limited evidence'
      : estimate?.pathMode === 'flat' ? 'Limited chart history' : 'Waiting for data'));
  const range = estimate?.range;
  put('move-label', range ? 'likely move' : 'projected move');
  if (range) tone('move', 0, `±${percent(range.movePct, 2)}`);
  else tone('move', estimate?.movePct, signed(estimate?.movePct));
  put('move-note', range ? `The price should stay within this about ${Math.round(range.coverage * 10)} times in 10. It could go either way.` : '');
  put('forecast-range-label', likelyRange(estimate).label);
  put('target', money(estimate?.target));
  put('forecast-range', rangeLabel(estimate));
  put('threshold', estimate ? `±${percent(estimate.thresholdPct, 2)}` : '—');
  put('agreement', estimate?.matches && estimate.movePct !== 0 ? percent(estimate.agreement * 100) : '—');
}

function renderFearGreed(index) {
  const card = byId('fear-greed');
  const publishedAt = Date.parse(index?.updatedAt);
  const available = Number.isInteger(index?.value) && index.value >= 0 && index.value <= 100
    && Boolean(index.label) && Number.isFinite(publishedAt);
  const stale = available && (disconnected || index.status === 'stale');
  card.dataset.state = available ? (stale ? 'stale' : 'ready') : 'unavailable';
  byId('fear-greed-reading').hidden = !available;
  byId('fear-greed-scale').hidden = !available;
  if (available) {
    put('fear-greed-value', index.value);
    put('fear-greed-label', index.label);
    card.style.setProperty('--fear-greed-position', `${index.value}%`);
    put('fear-greed-note', `${stale ? 'Last available' : 'Daily reading'} · ${indexDate.format(publishedAt)}`);
  } else {
    put('fear-greed-note', 'Daily index unavailable');
  }
}

function renderSentiment({ sentiment }) {
  renderFearGreed(sentiment.fearGreed);
  const label = sentiment.sources.some(source => source.weight > 0) ? sentimentLabel(sentiment.score) : 'No coverage';
  put('sentiment-tag', label);
  byId('sentiment-tag').dataset.tone = label.toLowerCase();
  for (const card of sourceCards) {
    const source = sentiment.sources.find(item => item.id === card.dataset.source);
    const status = card.querySelector('.source-info small');
    const number = card.querySelector('.source-numbers strong');
    const bar = card.querySelector('.source-track i');
    status.textContent = !source ? 'Connecting' : ['live', 'demo'].includes(source.status)
      ? source.score == null ? 'No recent items' : sentimentLabel(source.score)
      : sourceStates[source.status] ?? source.status;
    number.textContent = percent(source ? source.weight * 100 : null);
    bar.style.width = `${source ? source.weight * 100 : 0}%`;
  }
}

function renderMonitor({ market, forecast, model, outcomes, ghostScores, training, history }) {
  const estimate = forecast[horizon];
  const calibration = model?.calibration?.[horizon];
  put('matches', estimate?.matches ?? '—');
  put('settled', calibration?.samples ?? '—');
  put('accuracy', percent(calibration?.directionAccuracy == null ? null : calibration.directionAccuracy * 100));
  put('ghost-path-error', Number.isFinite(calibration?.pathMeanAbsoluteErrorPct)
    ? `${percent(calibration.pathMeanAbsoluteErrorPct, 3)} / ${percent(calibration.pathBaselineMeanAbsoluteErrorPct, 3)}` : '—');
  put('ghost-momentum-weight', percent(estimate?.momentumWeight * 100));
  put('outcomes', outcomes && market.mode !== 'demo' ? `${outcomes.settled} · ${outcomes.pending} pending` : '—');
  const evidence = ghostScores?.[horizon];
  put('ghost-live-error', evidence?.samples
    ? `${percent(evidence.forecastMaePct, 3)} / ${percent(evidence.flatMaePct, 3)} (${evidence.samples})` : 'Awaiting outcomes');
  put('range-live-coverage', evidence?.rangeSamples
    ? `${percent(evidence.rangeCoverage * 100)} of ${evidence.rangeSamples} (aim 80%)` : 'Awaiting outcomes');
  put('ghost-live-direction', evidence?.qualifiedDirections?.length ? evidence.qualifiedDirections.join(', ')
    : evidence?.samples ? 'Below qualification' : 'Collecting data');
  byId('training-state').dataset.state = training?.state ?? 'waiting';
  put('training-state', training?.state === 'trained' && training.validationMode === 'awaiting-forward'
    ? 'Forward test pending' : trainingStates[training?.state] ?? 'Waiting');
  put('training-detail-status', training?.detail ?? 'Waiting for the training service.');
  put('training-historical', count.format(training?.historicalExamples ?? 0));
  put('training-live', count.format(training?.liveExamples ?? 0));
  put('training-used', training?.trainingExamples ? `${count.format(training.trainingExamples)} · ${training.liveTrainingExamples ?? 0} live` : '—');
  put('training-validation', training?.validationExamples ?? '—');
  put('training-trained', training?.trainedAt ? new Date(training.trainedAt * 1000).toLocaleString() : '—');
  put('training-approved', training?.approvedHorizons?.join(', ') || 'None');
  put('history-coverage', history ? `${count.format(history.candles)} candles` : '—');
}

function render() {
  renderFeed();
  if (!snapshot) {
    if (disconnected) renderFearGreed();
    return;
  }
  const paths = snapshot.ghostPaths?.[horizon];
  const view = ghostView === 'latest' && !paths?.latest ? 'tracking' : ghostView;
  const track = view === 'latest' ? paths?.latest : view === 'tracking' ? paths?.active : null;
  for (const button of ghostViewButtons) {
    button.disabled = button.dataset.ghostView === 'latest' && !paths?.latest;
    button.setAttribute('aria-pressed', String(button.dataset.ghostView === view));
  }
  renderComparison(track, view, snapshot.market);
  const summarizesTarget = renderHourOutlook(snapshot, track, view);
  renderMarket(snapshot, track);
  renderForecast(snapshot, track, summarizesTarget);
  renderSentiment(snapshot);
  renderMonitor(snapshot);
}

async function refresh() {
  if (loading) return;
  loading = true;
  const control = byId('refresh');
  control.disabled = true;
  try {
    const response = await fetch('/api/snapshot', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Snapshot unavailable');
    snapshot = await response.json();
    disconnected = false;
  } catch {
    disconnected = true;
  } finally {
    loading = false;
    control.disabled = false;
    render();
  }
}

function openSource(card) {
  const source = snapshot?.sentiment.sources.find(item => item.id === card.dataset.source);
  put('source-title', source?.label ?? card.querySelector('.source-info strong').textContent);
  put('detail-status', source?.status === 'unconfigured' ? 'API access required' : source?.status ?? 'Connecting');
  put('detail-score', source?.score == null ? '—' : `${sentimentLabel(source.score)} · ${source.score.toFixed(2)}`);
  put('detail-count', source?.count ?? '—');
  put('detail-weight', percent(source ? source.weight * 100 : null));
  put('detail-reason', source?.reason ?? 'Waiting for a source update.');
  byId('source-detail').showModal();
}

function setMenu(isOpen) {
  byId('sidebar').classList.toggle('is-open', isOpen);
  byId('menu').setAttribute('aria-expanded', String(isOpen));
  byId('menu').setAttribute('aria-label', isOpen ? 'Close navigation' : 'Open navigation');
  byId('nav-scrim').hidden = !isOpen;
}

function selectSection() {
  const hash = window.location.hash;
  const selected = hash && hash !== '#forecast' ? hash : '#overview';
  for (const link of navLinks) {
    if (link.hash === selected) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
  setMenu(false);
}

for (const button of windowButtons) button.addEventListener('click', () => {
  if (!Object.hasOwn(windows, button.dataset.horizon)) return;
  horizon = button.dataset.horizon;
  for (const choice of windowButtons) choice.setAttribute('aria-pressed', String(choice === button));
  render();
});
for (const button of ghostViewButtons) button.addEventListener('click', () => {
  ghostView = button.dataset.ghostView;
  render();
});
for (const card of sourceCards) card.addEventListener('click', () => openSource(card));
for (const link of navLinks) link.addEventListener('click', () => setMenu(false));
byId('open-training').addEventListener('click', () => byId('training-detail').showModal());
byId('menu').addEventListener('click', () => setMenu(byId('menu').getAttribute('aria-expanded') === 'false'));
byId('nav-scrim').addEventListener('click', () => {
  setMenu(false);
  byId('menu').focus();
});
window.addEventListener('hashchange', selectSection);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && byId('menu').getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    byId('menu').focus();
  }
});
byId('refresh').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
selectSection();
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 5000);
