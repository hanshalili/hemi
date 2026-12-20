const MINUTE = 60;
const HOUR = 60 * MINUTE;
const LOOKBACK = 24 * HOUR;
const STALE_LIMIT = HOUR;

const NEWS_FEEDS = [
  'https://www.coindesk.com/arc/outboundfeeds/rss/?outputType=xml',
  'https://cointelegraph.com/rss/tag/bitcoin',
];

const SOURCES = [
  { id: 'reddit', label: 'Reddit', baseWeight: 0.3, interval: 5 * MINUTE, read: readReddit },
  { id: 'news', label: 'News', baseWeight: 0.4, interval: 3 * MINUTE, read: readNews },
  { id: 'x', label: 'X', baseWeight: 0.3, interval: 10 * MINUTE, read: readX },
];

const DEMO_TEXT = {
  reddit: [
    'Bitcoin breakout looks stronger this time', 'Accumulation near support has been steady',
    'Still bullish after that ETF inflow report', 'Price could fall if this range breaks',
    'Another day watching the BTC chart', 'Institutional adoption is picking up',
    'Recent gains are getting more attention outside crypto', 'A rebound off the weekly lows',
  ],
  news: [
    'Bitcoin ETF inflows rise as trading volumes recover', 'Bitcoin declines before rate decision',
    'Asset manager expands Bitcoin custody service', 'Bitcoin holds level ahead of treasury auction',
    'Bitcoin rebounds amid higher demand from funds', 'Bitcoin volatility eases after sell-off',
    'Corporate Bitcoin holdings rise in quarterly filing', 'Analysts track Bitcoin market reaction',
    'Bitcoin advances after two sessions of gains', 'Spot funds report Bitcoin outflows',
    'Bitcoin adoption grows among payment providers',
  ],
  x: [
    'BTC is bullish with that breakout', 'Look at this Bitcoin rally', 'Bitcoin to the moon',
    'Another BTC surge is coming', 'BTC is bullish with that breakout!', 'Accumulation keeps growing',
    'A big rebound for Bitcoin', 'BTC range tighter than yesterday', 'Bitcoin gains after open',
    'Bullish on BTC since the reversal',
  ],
};

const BULLISH = /\b(bullish|break(?:s|ing)? out|breakouts?|rall(?:y|ies|ied|ying)|gains?|surges?|soars?|rebounds?|recover(?:s|y|ed|ing)?|inflows?|accumulat(?:e|es|ing|ion)|adoption|all-time high|advances?|rise[sn]?|to the moon)\b/gi;
const BEARISH = /\b(bearish|breakdowns?|sell[- ]offs?|outflows?|crash(?:es|ed|ing)?|plunges?|falls?|slumps?|declines?|loss(?:es)?|drops?|liquidations?|sell pressure|lower lows?|loses support)\b/gi;
const NEGATED = /\b(?:no|not|never|without|unlikely)\b(?:\s+[\w'-]+){0,2}\s*$/i;
const BITCOIN = /\b(?:bitcoin|btc)\b/i;
const ENTITIES = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' };

const cache = new Map();
let redditGrant;

const epoch = () => Math.floor(Date.now() / 1000);

class SourceError extends Error {}

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(4_000) });
  if (response.status === 401 || response.status === 403) {
    throw new SourceError('Provider rejected access');
  }
  if (response.status === 402 || response.status === 429) {
    throw new SourceError('Provider limit reached');
  }
  if (!response.ok) throw new SourceError('Provider temporarily unavailable');
  return response;
}

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|nbsp|quot);/gi, (entity, name) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()];
      const hex = name[1].toLowerCase() === 'x';
      const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .trim();
}

function readRss(xml) {
  if (!/<rss[\s>][\s\S]*<channel[\s>]/i.test(xml)) throw new SourceError('Invalid RSS feed');

  return Array.from(xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi), ([, entry]) => {
    const text = decodeXml(entry.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const date = entry.match(/<pubDate>([^<]*)<\/pubDate>/i)?.[1] ?? '';
    return { text, time: Math.floor(Date.parse(date) / 1000) };
  }).filter(({ text }) => BITCOIN.test(text));
}

async function readNews() {
  const results = await Promise.allSettled(NEWS_FEEDS.map(async url => {
    const response = await request(url, { headers: { Accept: 'application/rss+xml, application/xml' } });
    return readRss(await response.text());
  }));
  const available = results.filter(result => result.status === 'fulfilled');
  if (available.length === 0) throw new SourceError('News publishers unavailable');
  return available.flatMap(result => result.value);
}

function isConfigured(id) {
  if (id === 'news') return true;
  if (id === 'x') return Boolean(process.env.X_BEARER_TOKEN?.trim());
  return Boolean(process.env.REDDIT_ACCESS_TOKEN?.trim() || (
    process.env.REDDIT_CLIENT_ID?.trim() && process.env.REDDIT_CLIENT_SECRET?.trim()
  ));
}

async function getRedditToken(userAgent) {
  if (process.env.REDDIT_ACCESS_TOKEN?.trim()) return process.env.REDDIT_ACCESS_TOKEN.trim();
  if (redditGrant?.expiresAt > epoch()) return redditGrant.token;

  const credentials = `${process.env.REDDIT_CLIENT_ID.trim()}:${process.env.REDDIT_CLIENT_SECRET.trim()}`;
  const response = await request('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: `Basic ${Buffer.from(credentials).toString('base64')}`, 'User-Agent': userAgent },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  const result = await response.json();
  if (typeof result.access_token !== 'string') throw new SourceError('Reddit OAuth token unavailable');
  redditGrant = { token: result.access_token, expiresAt: epoch() + Number(result.expires_in) - MINUTE };
  return redditGrant.token;
}

async function readReddit() {
  const userAgent = process.env.REDDIT_USER_AGENT || 'web:bitcoin-signal-terminal:v1.0.0';
  const token = await getRedditToken(userAgent);
  const response = await request('https://oauth.reddit.com/r/Bitcoin+BitcoinMarkets/new?limit=60&raw_json=1', {
    redirect: 'error',
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': userAgent },
  });
  const { data } = await response.json();
  if (!Array.isArray(data?.children)) throw new SourceError('Invalid Reddit listing');
  return data.children.map(({ data: post }) => ({
    text: post.title,
    time: post.created_utc,
  }));
}

async function readX() {
  const url = new URL('https://api.x.com/2/tweets/search/recent');
  url.search = new URLSearchParams({
    query: '(bitcoin OR btc) lang:en -is:retweet',
    start_time: new Date((epoch() - LOOKBACK) * 1000).toISOString(),
    max_results: '40',
    'tweet.fields': 'created_at',
  });
  const response = await request(url, {
    redirect: 'error',
    headers: { Authorization: `Bearer ${process.env.X_BEARER_TOKEN.trim()}` },
  });
  const result = await response.json();
  if (result.meta?.result_count === 0) return [];
  if (!Array.isArray(result.data)) throw new SourceError('Invalid X listing');
  return result.data.map(post => ({ text: post.text, time: Math.floor(Date.parse(post.created_at) / 1000) }));
}

function cleanText(text) {
  return text.toLowerCase().replace(/https?:\/\/\S+|@\w+/g, ' ').replace(/\s+/g, ' ').trim();
}

function textScore(text) {
  let score = 0;
  for (const [pattern, polarity] of [[BULLISH, 1], [BEARISH, -1]]) {
    const matched = new Set();
    for (const match of text.matchAll(pattern)) {
      const negated = NEGATED.test(text.slice(Math.max(0, match.index - 40), match.index));
      const direction = negated ? -0.7 * polarity : polarity;
      const token = `${match[0]}:${direction}`;
      if (matched.has(token)) continue;
      matched.add(token);
      score += direction;
    }
  }
  return Math.tanh(score * 0.85);
}

function summarize(records, now) {
  const fingerprints = new Set();
  let total = 0;
  let denominator = 0;
  let positives = 0;
  let negatives = 0;
  let duplicates = 0;
  const recent = records.filter(({ text, time }) => typeof text === 'string'
    && Number.isFinite(time) && time <= now + MINUTE && time >= now - LOOKBACK);
  recent.sort((a, b) => b.time - a.time);

  for (const { text, time } of recent) {
    const clean = cleanText(text);
    const fingerprint = clean.replace(/[^a-z0-9 ]/g, '').replace(/\b\d+\b/g, '#').trim();
    if (!fingerprint) continue;
    if (fingerprints.has(fingerprint)) {
      duplicates++;
      continue;
    }
    fingerprints.add(fingerprint);

    const score = textScore(clean);
    const decay = 2 ** (-Math.max(0, now - time) / (8 * HOUR));
    total += score * decay;
    denominator += decay;
    positives += Math.max(0, score) * decay;
    negatives += Math.max(0, -score) * decay;
  }

  const count = fingerprints.size;
  if (count === 0) return { count, score: null, reliability: 0, reason: 'No recent Bitcoin items' };

  // Damp small, repetitive, or uniformly directional samples before combining sources.
  const concentration = Math.abs(positives - negatives) / Math.max(1, positives + negatives);
  const duplicateRate = duplicates / (count + duplicates);
  const reliability = Math.min(1, Math.sqrt(denominator / 12))
    * (1 - 0.55 * Math.max(0, concentration - 0.35) / 0.65)
    * (1 - 0.65 * duplicateRate);
  const reasons = [];
  if (denominator < 6) reasons.push('Small recent sample');
  if (concentration > 0.65) reasons.push('One-sided coverage');
  if (duplicateRate > 0.12) reasons.push('Repeated posts');
  return {
    count,
    score: total / denominator,
    reliability,
    reason: reasons.join(' · ') || 'Fresh sample',
  };
}

function readSnapshot(source, now) {
  if (!isConfigured(source.id)) {
    return { status: 'unconfigured', reason: 'API credentials required', count: 0, score: null, reliability: 0 };
  }

  const entry = cache.get(source.id) ?? {};
  if (entry.pending) return entry.pending;
  if (entry.value && now < entry.nextAt) return entry.value;

  entry.pending = (async () => {
    try {
      const records = await source.read();
      const fetchedAt = epoch();
      const summary = summarize(records, fetchedAt);
      entry.value = { ...summary, fetchedAt, status: 'live' };
      entry.lastGood = summary.count > 0 ? entry.value : undefined;
    } catch (error) {
      const reason = error instanceof SourceError ? error.message : 'Provider unreachable';
      if (entry.lastGood && epoch() - entry.lastGood.fetchedAt < STALE_LIMIT) {
        entry.value = { ...entry.lastGood, status: 'stale', reliability: 0, reason: `Last sample · ${reason}` };
      } else {
        entry.lastGood = undefined;
        entry.value = { status: 'unavailable', reason, count: 0, score: null, reliability: 0 };
      }
    } finally {
      entry.nextAt = epoch() + source.interval;
      entry.pending = undefined;
    }
    return entry.value;
  })();
  cache.set(source.id, entry);
  return entry.pending;
}

function scoreDemo(source, now) {
  const records = DEMO_TEXT[source.id].map((text, index) => ({ text, time: now - index * 9 * MINUTE }));
  return { ...summarize(records, now), status: 'demo', fetchedAt: now };
}

export async function getSentiment({ demo = false } = {}) {
  const now = epoch();
  const snapshots = await Promise.all(SOURCES.map(async source => ({
    ...source,
    ...(demo ? scoreDemo(source, now) : await readSnapshot(source, now)),
  })));

  const combined = snapshots.map(source => {
    const peers = snapshots.filter(peer => peer.id !== source.id && peer.reliability > 0);
    const peerWeight = peers.reduce((sum, peer) => sum + peer.reliability * peer.baseWeight, 0);
    const peerScore = peerWeight > 0
      ? peers.reduce((sum, peer) => sum + peer.score * peer.reliability * peer.baseWeight, 0) / peerWeight
      : 0;
    const disagreement = Math.max(0, -source.score * peerScore) * Math.min(1, peerWeight / 0.3);
    const effective = source.baseWeight * source.reliability * (1 - 0.65 * disagreement);
    const reason = disagreement > 0.1 ? `${source.reason} · Conflicts with other feeds` : source.reason;
    return { ...source, reason, effective };
  });

  const coverage = combined.reduce((sum, source) => sum + source.effective, 0);
  // Relative source shares aid comparison. Coverage preserves the penalty when only one feed is available.
  const score = combined.reduce((sum, source) => sum + source.score * source.effective, 0);
  return {
    score,
    coverage,
    sources: combined.map(({ id, label, score, effective, count, status, reason, fetchedAt }) => ({
      id, label, score, weight: coverage > 0 ? effective / coverage : 0,
      count, status, reason, updatedAt: fetchedAt ?? null,
    })),
    updatedAt: Math.max(0, ...combined.map(source => source.fetchedAt ?? 0)) || null,
  };
}
