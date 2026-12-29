import { createServer } from 'node:http';
import { access, constants, mkdir, readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { combineMarketHistory, createMarketFeed } from './lib/market.mjs';
import { createForecaster, GHOST_MODEL_VERSION } from './lib/forecast.mjs';
import { getSentiment } from './lib/sentiment.mjs';
import { createFearGreedFeed } from './lib/fear-greed.mjs';
import { createOutcomeTracker } from './lib/outcomes.mjs';
import { createTrainingSupervisor } from './lib/training.mjs';
import { createHistoricalArchive } from './lib/history.mjs';
import { applyLiveGhostGate, evaluateGhostOutcomes } from './lib/ghost-evaluation.mjs';
import { createGhostPathTracker } from './lib/ghost-path-tracker.mjs';
import { createNextHourForecaster } from './lib/next-hour.mjs';
import { addLikelyRanges } from './lib/range-model.mjs';

const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';
const root = fileURLToPath(new URL('./', import.meta.url));
const configuredDataDirectory = process.env.HEMI_DATA_DIR?.trim();
const dataDirectory = configuredDataDirectory ? resolve(configuredDataDirectory) : resolve(root, '.signal');
if (configuredDataDirectory) {
  try {
    await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
    await access(dataDirectory, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch (error) {
    throw new Error('HEMI_DATA_DIR must be a readable and writable directory.', { cause: error });
  }
}
const marketFeed = createMarketFeed({ demo: process.env.DEMO === '1', includeMinutes: false });
const fearGreedFeed = process.env.DEMO === '1' ? undefined : createFearGreedFeed();
const archive = createHistoricalArchive({ dataDirectory, includeMinutes: false });
const forecastMarket = createForecaster();
const forecastDemo = createForecaster();
const assessNextHour = createNextHourForecaster();
const outcomes = createOutcomeTracker(resolve(dataDirectory, 'outcomes.json'));
const ghostPaths = process.env.DEMO === '1' ? null : createGhostPathTracker(resolve(dataDirectory, 'ghost-paths.json'));
const training = createTrainingSupervisor({
  root,
  dataDirectory,
  enabled: process.env.DEMO !== '1' && (process.env.HEMI_LLM ?? process.env.SIGNAL_LLM) !== '0',
});
const publicFiles = new Set([
  'index.html', 'styles.css', 'app.js', 'chart.js', 'chart-candles.js', 'hemi.svg',
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
};
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};
let liveSentiment = { score: 0, sources: [], updatedAt: null };
let sentimentRequest;
let sentimentCheckedAt = 0;
const modelingHistories = new Map();
const ghostEvidence = new Map();

function withHistory(market, now) {
  if (!market.source || market.mode === 'demo') return market;
  const saved = archive.get(market.source);
  const history = combineMarketHistory(market.candles, saved.candles, now, modelingHistories.get(market.source));
  modelingHistories.set(market.source, history);
  return { ...market, candles: history.bars };
}

function checkSentiment(now) {
  if (sentimentRequest || now - sentimentCheckedAt < 45) return;
  sentimentCheckedAt = now;
  sentimentRequest = getSentiment().then(value => { liveSentiment = value; }).catch(() => {
    liveSentiment = { score: 0, sources: [], updatedAt: null };
  }).finally(() => { sentimentRequest = undefined; });
}

function buildForecast(market, sentiment, now) {
  const forecaster = market.mode === 'demo' ? forecastDemo : forecastMarket;
  const backfill = market.mode === 'demo' ? [] : archive.get('coinbase').candles;
  const result = forecaster({ ...market, now, sentiment: sentiment.score, liveQuoteAt: market.quoteAt });
  return { ...result, forecast: addLikelyRanges(result.forecast, market.candles, backfill) };
}

function liveEvidence(source, now) {
  const settled = outcomes.settled();
  const minute = Math.floor(now / 60);
  const cached = ghostEvidence.get(source);
  if (cached?.settled === settled && cached.minute === minute) return cached.scores;
  const scores = evaluateGhostOutcomes(settled, { source, version: GHOST_MODEL_VERSION, now });
  ghostEvidence.set(source, { settled, minute, scores });
  return scores;
}

function visibleForecast(market, forecast, scores, nextHour) {
  const candidates = Object.fromEntries(Object.entries(forecast).map(([window, estimate]) => [window, {
    ...estimate, candidateSignal: estimate.signal,
  }]));
  const hour = candidates['1h'];
  if (nextHour && nextHour.source === market.source && hour?.points[0]?.time === nextHour.startTime) {
    hour.nextHour = nextHour;
  }
  return applyLiveGhostGate(training.apply({ market, forecast: candidates }), scores);
}

async function snapshot() {
  const now = Math.floor(Date.now() / 1000);
  const market = marketFeed.get();
  if (process.env.DEMO !== '1') checkSentiment(now);
  const sentiment = market.mode === 'demo' ? await getSentiment({ demo: true }) : liveSentiment;
  const modelingMarket = withHistory(market, now);
  const projection = buildForecast(modelingMarket, sentiment, now);
  const scores = liveEvidence(market.source, now);
  return {
    market: { ...market, candles: market.candles.slice(-290) },
    sentiment: { ...sentiment, fearGreed: fearGreedFeed?.get() ?? null },
    model: projection.model,
    forecast: visibleForecast(market, projection.forecast, scores, assessNextHour(modelingMarket, now)),
    ghostScores: scores,
    ghostPaths: ghostPaths?.snapshot(market, now) ?? {},
    outcomes: outcomes.status(),
    training: training.status(),
    history: archive.status(),
    now,
  };
}

function send(request, response, status, type, payload, cache = 'no-store') {
  response.writeHead(status, { ...headers, 'Content-Type': type, 'Cache-Control': cache });
  response.end(request.method === 'HEAD' ? undefined : payload);
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    send(request, response, 405, 'text/plain', 'Method not allowed');
    return;
  }
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/healthz') {
      send(request, response, 200, 'text/plain; charset=utf-8', 'ok');
      return;
    }
    if (path === '/api/snapshot') {
      send(request, response, 200, 'application/json', JSON.stringify(await snapshot()));
      return;
    }
    const file = path === '/' ? 'index.html' : path.slice(1);
    if (!publicFiles.has(file)) {
      send(request, response, 404, 'text/plain', 'Not found');
      return;
    }
    const data = await readFile(new URL(`./public/${file}`, import.meta.url));
    send(request, response, 200, contentTypes[extname(file)], data, 'no-cache');
  } catch (error) {
    console.error(error.message);
    send(request, response, 503, 'text/plain', 'Hemi is temporarily unavailable');
  }
});

server.listen(port, host, () => {
  console.log(`Hemi is running at http://${host}:${server.address().port}`);
  marketFeed.get();
  fearGreedFeed?.get();
});

if (process.env.DEMO !== '1') {
  let lastOutcomeError;
  let lastPathError;
  setInterval(() => {
    const now = Math.floor(Date.now() / 1000);
    const market = marketFeed.get();
    checkSentiment(now);
    archive.update(market, now)?.catch(error => console.error('Historical exchange data:', error.message));
    const live = market.mode === 'live';
    const modelingMarket = live ? withHistory(market, now) : market;
    const sentiment = liveSentiment;
    const { forecast } = live ? buildForecast(modelingMarket, sentiment, now) : { forecast: {} };
    const visible = live ? visibleForecast(market, forecast, liveEvidence(market.source, now), assessNextHour(modelingMarket, now)) : {};
    const archives = { coinbase: archive.get('coinbase').candles };
    // Live estimates can follow the quote immediately. Wait for the exchange's current candle before pinning.
    const origin = visible['1h']?.points[0];
    const readyToPin = origin && origin.time === market.candles.at(-1)?.time;
    ghostPaths.update({ market, forecast: readyToPin ? visible : {}, now, archives }).then(() => {
      lastPathError = undefined;
    }).catch(error => {
      if (lastPathError !== error.message) console.error(`Ghost path tracker: ${error.message}`);
      lastPathError = error.message;
    });
    outcomes.update({ market, sentiment, forecast: visible, now, archives }).then(() => {
      lastOutcomeError = undefined;
    }).catch(error => {
      if (lastOutcomeError !== error.message) console.error(`Outcome collector: ${error.message}`);
      lastOutcomeError = error.message;
    }).finally(() => {
      if (live) training.update({ market: modelingMarket, sentiment, forecast, now, archiveReady: archive.status().state === 'ready' });
    });
  }, 5000).unref();
}
