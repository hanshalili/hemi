const palette = {
  up: '#68ba9b',
  down: '#d98086',
  forecast: '#dedbff',
  actual: '#6ee7c0',
  baseline: 'rgba(220, 216, 230, 0.43)',
  grid: 'rgba(255, 255, 255, 0.075)',
  guide: 'rgba(233, 229, 244, 0.28)',
  muted: '#a7a7ad',
  light: '#f0f0f1',
  surface: '#242425',
};

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const volume = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const signedPercent = new Intl.NumberFormat('en-US', {
  style: 'percent', maximumFractionDigits: 3, minimumFractionDigits: 2, signDisplay: 'exceptZero',
});
const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const preciseClock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const minuteSteps = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440];
const font = 'ui-monospace, SFMono-Regular, Consolas, monospace';
const priceLabel = (value) => `$${number.format(value)}`;
const exactPrice = (value) => dollars.format(value);
const timeLabel = (value, precise = false) => (precise ? preciseClock : clock).format(value * 1000);
const volumeLabel = (value) => `${volume.format(value)} BTC`;
const barSeconds = 300;

function elapsedLabel(seconds) {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `+${minutes}m`;
  return `+${hours}h${remainder ? `${remainder}m` : ''}`;
}

function nicePriceStep(range) {
  const base = 10 ** Math.floor(Math.log10(range));
  return base * ([1, 2, 2.5, 5, 10].find((step) => step * base >= range) ?? 10);
}

function priceDomain(low, high, minimumSpan) {
  const center = (low + high) / 2;
  const span = Math.max((high - low) * 1.24, minimumSpan, 4);
  return { min: center - span / 2, max: center + span / 2 };
}

function quoteFraction({ min, max }, quote) {
  return (max - quote) / (max - min);
}

function alignQuote({ min, max }, quote, fraction) {
  const span = Math.max((max - quote) / fraction, (quote - min) / (1 - fraction));
  return { min: quote - span * (1 - fraction), max: quote + span * fraction };
}

function priceY({ min, max }, top, bottom) {
  return (value) => bottom - (value - min) / (max - min) * (bottom - top);
}

function priceAtY({ min, max }, top, bottom, y) {
  return min + (bottom - y) / (bottom - top) * (max - min);
}

function timeStep(span, pixels, spacing) {
  const seconds = span / Math.max(1, Math.floor(pixels / spacing));
  return (minuteSteps.find((minutes) => minutes * 60 >= seconds) ?? 2880) * 60;
}

function nearestIndex(samples, value, coordinate = (sample) => sample.time) {
  return samples.reduce((best, sample, index) => (
    Math.abs(coordinate(sample) - value) < Math.abs(coordinate(samples[best]) - value) ? index : best
  ), 0);
}

function prepareCanvas(canvas, context, width, height) {
  const pixelRatio = Math.min(devicePixelRatio || 1, 3);
  const physicalWidth = Math.round(width * pixelRatio);
  const physicalHeight = Math.round(height * pixelRatio);
  if (canvas.width !== physicalWidth) canvas.width = physicalWidth;
  if (canvas.height !== physicalHeight) canvas.height = physicalHeight;
  context.setTransform(physicalWidth / width, 0, 0, physicalHeight / height, 0, 0);
  context.clearRect(0, 0, width, height);
}

function drawLabel(context, value, x, y, { color = palette.muted, size = 10, align = 'left', bold = false } = {}) {
  context.font = `${bold ? '600 ' : ''}${size}px ${font}`;
  context.textAlign = align;
  context.textBaseline = 'middle';
  context.fillStyle = color;
  context.fillText(value, x, y);
}

function traceForecast(context, points, x, y) {
  context.beginPath();
  context.moveTo(x(points[0].time), y(points[0].price));
  for (const point of points.slice(1)) {
    context.lineTo(x(point.time), y(point.price));
  }
}

function strokeForecast(context) {
  context.lineJoin = 'bevel';
  context.lineCap = 'round';
  context.strokeStyle = 'rgba(190, 182, 247, 0.14)';
  context.lineWidth = 4.5;
  context.stroke();
  context.strokeStyle = palette.forecast;
  context.lineWidth = 2.25;
  context.stroke();
}

function connectedActual(left, right) {
  const nextClose = (Math.floor(left.time / barSeconds) + 1) * barSeconds;
  return Boolean(right && right.time <= nextClose);
}

function pointOnLine(points, time, connected = () => true) {
  const tolerance = 1e-6;
  const index = points.findIndex((point) => point.time >= time - tolerance);
  const right = points[index];
  if (!right) return null;
  if (Math.abs(time - right.time) <= tolerance) return right;
  const left = points[index - 1];
  if (!left || !connected(left, right)) return null;
  const ratio = (time - left.time) / (right.time - left.time);
  const at = (key) => left[key] + (right[key] - left[key]) * ratio;
  const point = { time, price: at('price'), interpolated: true };
  if (Number.isFinite(left.low) && Number.isFinite(right.low)) point.low = at('low');
  if (Number.isFinite(left.high) && Number.isFinite(right.high)) point.high = at('high');
  return point;
}

function observedPath(comparison, points) {
  const confirmed = new Map((comparison?.actual ?? []).filter(({ price }) => Number.isFinite(price) && price > 0)
    .map((point) => [point.time, point]));
  const closes = points.slice(1).map(({ time }) => confirmed.get(time)).filter(Boolean);
  const latest = closes.at(-1) ?? points[0];
  const quote = comparison?.live;
  const live = Number.isFinite(quote?.price) && quote.price > 0 && quote.time > latest.time && quote.time <= points.at(-1).time
    ? quote : null;
  return { closes, live, path: [points[0], ...closes, ...(live ? [live] : [])] };
}

function futureSample(points, observed, time) {
  const point = pointOnLine(points, time);
  if (!point) return null;
  const actual = observed ? pointOnLine(observed.path, point.time, connectedActual) : null;
  let actualLabel;
  if (actual?.interpolated) {
    const lastClose = observed.closes.at(-1)?.time ?? points[0].time;
    actualLabel = point.time > lastClose ? 'Live line (interp.)' : 'Actual (interp.)';
  }
  else if (actual && actual === observed?.live) actualLabel = 'Live quote';
  else if (actual === points[0]) actualLabel = 'Opening quote';
  else if (actual) actualLabel = 'Actual close';
  const index = points.indexOf(point);
  const previous = index > 0 ? points[index - 1] : null;
  const stepChange = previous ? point.price / previous.price - 1 : null;
  const moveLabel = previous && point.time - previous.time < barSeconds ? 'Since start' : '5m move';
  return { time: point.time, point, actual, actualLabel, stepChange, moveLabel };
}

export function createMarketChart(canvas) {
  const context = canvas.getContext('2d');
  const initialDescription = canvas.getAttribute('aria-description');
  let data = { candles: [], points: [], candleSeconds: 300, historySeconds: 28800, comparison: null, banded: false };
  let frame = null;
  let samples = [];
  let pointer = null;
  let selection = null;

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(render);
  }

  function line(x1, y1, x2, y2, color, dash = []) {
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.setLineDash(dash);
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
    context.setLineDash([]);
  }

  function label(value, x, y, style) {
    drawLabel(context, value, x, y, style);
  }

  function pill(value, x, y, width, fill, color, size = 10) {
    context.beginPath();
    context.roundRect(x, y - 9, width, 18, 5);
    context.fillStyle = fill;
    context.fill();
    label(value, x + width / 2, y, { color, align: 'center', bold: true, size });
  }

  function marker(x, y, radius, fill, border) {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fillStyle = fill;
    context.fill();
    context.strokeStyle = border;
    context.lineWidth = 1.25;
    context.stroke();
  }

  function describe(sample) {
    if (!sample) return '';
    const time = inspectionTime(sample);
    if (sample.candle) {
      const { open, high, low, close, volume } = sample.candle;
      return `${time}. Open ${exactPrice(open)}. High ${exactPrice(high)}. Low ${exactPrice(low)}. ${candleCloseLabel(sample)} ${exactPrice(close)}. Volume ${volumeLabel(volume ?? 0)}.`;
    }
    const { point, actual, actualLabel, stepChange, moveLabel } = sample;
    const actualDescription = actual ? ` ${actualLabel} ${exactPrice(actual.price)}.` : '';
    const error = actualLabel === 'Actual close' ? ` Ghost error ${exactPrice(Math.abs(point.price - actual.price))}.` : '';
    const move = stepChange === null ? '' : ` ${moveLabel} ${signedPercent.format(stepChange)}.`;
    const range = Number.isFinite(point.low) && Number.isFinite(point.high)
      ? ` Range ${exactPrice(point.low)} to ${exactPrice(point.high)}.` : '';
    return `${time}. Projected price ${exactPrice(point.price)}.${actualDescription}${error}${move}${range}`;
  }

  function inspectionTime({ candle, time }) {
    const timestamp = timeLabel(time, time % 60 !== 0);
    if (!candle) return `${timestamp} UTC`;
    return `${timeLabel(candle.time)}–${timestamp} UTC`;
  }

  function candleCloseLabel({ candle, time }) {
    return time < candle.time + data.candleSeconds ? 'Last price' : 'Close';
  }

  function drawTooltip(sample, sampleX, sampleY, width, height) {
    const { candle, point, actual, actualLabel, stepChange, moveLabel } = sample;
    const rows = [];
    if (candle) rows.push(
      ['Open', exactPrice(candle.open)], ['High', exactPrice(candle.high)], ['Low', exactPrice(candle.low)],
      [candleCloseLabel(sample), exactPrice(candle.close)], ['Volume', volumeLabel(candle.volume ?? 0)],
    );
    if (point) rows.push(['Projected', exactPrice(point.price), palette.forecast]);
    if (actual) rows.push([actualLabel, exactPrice(actual.price), palette.actual]);
    if (actualLabel === 'Actual close') rows.push(['Ghost error', exactPrice(Math.abs(point.price - actual.price))]);
    if (Number.isFinite(stepChange) && actualLabel !== 'Live quote') rows.push([moveLabel, signedPercent.format(stepChange)]);
    const range = point && Number.isFinite(point.low) && Number.isFinite(point.high)
      ? `${exactPrice(point.low)} – ${exactPrice(point.high)}` : null;
    const boxWidth = Math.min(width - 10, candle ? 194 : 206);
    const padding = 11;
    context.font = `10px ${font}`;
    const wrapRange = range && context.measureText(`Range    ${range}`).width > boxWidth - padding * 2;
    if (range) rows.push(['Range', wrapRange ? '' : range]);

    const rowCount = rows.length + Number(Boolean(wrapRange));
    const rowHeight = Math.min(height < 150 ? 12 : 17, (height - 42) / rowCount);
    const boxHeight = 34 + rowCount * rowHeight;
    const left = sampleX + boxWidth + 19 < width ? sampleX + 12 : Math.max(4, sampleX - boxWidth - 12);
    const top = Math.max(4, Math.min(height - boxHeight - 4, sampleY - boxHeight / 2));
    context.beginPath();
    context.roundRect(left, top, boxWidth, boxHeight, 8);
    context.fillStyle = palette.surface;
    context.fill();
    context.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    context.lineWidth = 1;
    context.stroke();
    label(candle ? 'BTC/USD' : actualLabel === 'Live quote' ? 'Live · unscored' : 'Ghost', left + padding, top + 15, {
      color: candle ? palette.light : actualLabel === 'Live quote' ? palette.actual : palette.forecast, bold: true,
    });
    label(inspectionTime(sample), left + boxWidth - padding, top + 15, { align: 'right' });
    line(left + padding, top + 27, left + boxWidth - padding, top + 27, palette.grid);
    rows.forEach(([key, value, color = palette.light], index) => {
      const y = top + 30 + rowHeight * (index + 0.5);
      label(key, left + padding, y);
      if (value) label(value, left + boxWidth - padding, y, { color, align: 'right', bold: key === 'Projected' || key === 'Actual close' });
    });
    if (wrapRange) label(range, left + padding, top + 30 + rowHeight * (rows.length + 0.5), { color: palette.light });
  }

  function drawCandles(candles, x, y, span, top, volumeTop, bottom, compact) {
    const maxVolume = Math.max(1, ...candles.map(({ candle }) => candle.volume || 0));
    const bodyWidth = Math.max(1, Math.min(compact ? 7 : 11, span * 0.74));
    for (const { candle, time } of candles) {
      const center = x(time);
      const positive = candle.close >= candle.open;
      const color = positive ? palette.up : palette.down;
      const bodyTop = Math.min(y(candle.open), y(candle.close));
      const volumeHeight = (candle.volume || 0) / maxVolume * (bottom - volumeTop);
      context.fillStyle = positive ? 'rgba(104, 186, 155, 0.22)' : 'rgba(217, 128, 134, 0.22)';
      context.fillRect(center - bodyWidth / 2, bottom - volumeHeight, bodyWidth, volumeHeight);
      line(center, Math.max(top, y(candle.high)), center, y(candle.low), color);
      context.fillStyle = color;
      context.fillRect(center - bodyWidth / 2, bodyTop, bodyWidth, Math.max(1.2, Math.abs(y(candle.open) - y(candle.close))));
    }
  }

  function drawGhost(points, x, y, top, bottom, banded) {
    traceForecast(context, banded ? points.map(({ time, high }) => ({ time, price: high })) : points, x, y);
    if (banded) {
      for (const point of points.toReversed()) context.lineTo(x(point.time), y(point.low));
    } else {
      context.lineTo(x(points.at(-1).time), bottom);
      context.lineTo(x(points[0].time), bottom);
    }
    context.closePath();
    const fill = context.createLinearGradient(0, top, 0, bottom);
    fill.addColorStop(0, 'rgba(190, 182, 247, 0.19)');
    fill.addColorStop(1, `rgba(190, 182, 247, ${banded ? 0.19 : 0.02})`);
    context.fillStyle = fill;
    context.fill();
    traceForecast(context, points, x, y);
    strokeForecast(context);
  }

  function drawActual(origin, { closes, live }, x, y) {
    const path = [origin, ...closes];
    let previous = origin;
    context.beginPath();
    context.moveTo(x(origin.time), y(origin.price));
    for (const point of closes) {
      if (connectedActual(previous, point)) context.lineTo(x(point.time), y(point.price));
      else context.moveTo(x(point.time), y(point.price));
      previous = point;
    }
    context.strokeStyle = palette.actual;
    context.lineWidth = 1.8;
    context.stroke();

    for (const [index, point] of path.entries()) {
      if (index === 0) continue;
      const isolated = !connectedActual(path[index - 1], point) && !connectedActual(point, path[index + 1]);
      if (isolated || point === previous) marker(x(point.time), y(point.price), point === previous ? 3.3 : 2.2, palette.actual, palette.surface);
    }
    if (live) {
      if (connectedActual(previous, live)) line(x(previous.time), y(previous.price), x(live.time), y(live.price), palette.actual, [3, 3]);
      marker(x(live.time), y(live.price), 3.3, palette.surface, palette.actual);
    }
  }

  function drawPriceAxis(domain, y, pane, axis) {
    const step = nicePriceStep(Math.max(1, (domain.max - domain.min) / axis.tickCount));
    for (let value = Math.ceil(domain.min / step) * step; value <= domain.max; value += step) {
      const level = y(value);
      line(pane.left, level, pane.right, level, palette.grid);
      if (Math.abs(level - axis.tagY) >= 15) {
        label(priceLabel(value), axis.x, level, { align: axis.align, size: axis.size });
      }
    }
  }

  function render() {
    frame = null;
    const { width, height } = canvas.getBoundingClientRect();
    if (width < 150 || height < 100) return;
    prepareCanvas(canvas, context, width, height);

    const latest = data.candles.at(-1);
    if (!latest) {
      samples = [];
      label('Awaiting market data', width / 2, height / 2, { align: 'center', size: 12 });
      return;
    }

    const base = data.points[0];
    const lastPoint = data.points.at(-1);
    const target = lastPoint?.time > base?.time ? lastPoint : null;
    const quoteAt = data.comparison?.quoteAt ?? data.quoteAt;
    const hasQuote = Number.isFinite(quoteAt) && quoteAt > 0;
    const canAnchor = target && hasQuote && quoteAt >= base.time && quoteAt < data.points[1].time;
    const points = canAnchor ? [{ ...base, time: quoteAt }, ...data.points.slice(1)] : data.points;
    const origin = points[0];
    const observed = target && data.comparison ? observedPath(data.comparison, points) : null;
    const price = target ? origin.price : (data.price > 0 ? data.price : latest.close);
    const now = target ? origin.time : hasQuote ? quoteAt : (latest.closeTime ?? latest.time);
    const historySpan = Math.max(data.historySeconds, data.candleSeconds * 2);
    const start = now - historySpan;
    const forecastSpan = target ? target.time - now : 0;
    const candles = data.candles
      .filter((candle) => candle.time <= now)
      .map((candle) => ({ candle, time: Math.min(candle.closeTime ?? candle.time + data.candleSeconds, now) }))
      .filter(({ candle, time }) => time >= start && time > candle.time);
    const compact = width < 500;
    const size = compact ? 9 : 10;
    const tagPrice = width >= 375 ? exactPrice : priceLabel;
    const top = 28;
    const bottom = height - 24;
    const volumeTop = bottom - Math.min(32, height * 0.1);
    const priceBottom = volumeTop - 7;
    let historyDomain = priceDomain(
      Math.min(price, ...candles.map(({ candle }) => candle.low)),
      Math.max(price, ...candles.map(({ candle }) => candle.high)), price * 0.0009,
    );
    let forecastDomain = null;
    if (target) {
      const projectedPrices = points.map((point) => point.price);
      if (data.banded) projectedPrices.push(target.low, target.high);
      if (observed) {
        for (const close of observed.closes) projectedPrices.push(close.price);
        if (observed.live) projectedPrices.push(observed.live.price);
      }
      forecastDomain = priceDomain(Math.min(...projectedPrices), Math.max(...projectedPrices), price * 0.0018);
      // The joined panes share the opening quote, but each uses its own price scale.
      const fraction = (quoteFraction(historyDomain, price) + quoteFraction(forecastDomain, price)) / 2;
      const anchor = Math.max(0.33, Math.min(0.67, fraction));
      historyDomain = alignQuote(historyDomain, price, anchor);
      forecastDomain = alignQuote(forecastDomain, price, anchor);
    }

    context.font = `600 ${size}px ${font}`;
    const historyTagWidth = Math.ceil(context.measureText(tagPrice(Math.max(price, historyDomain.max))).width) + 8;
    const left = historyTagWidth + 9;
    const forecastTagWidth = target ? Math.ceil(context.measureText(tagPrice(forecastDomain.max)).width) + 8 : 0;
    const right = width - forecastTagWidth - 9;
    const forecastWidth = target ? (right - left) * 0.53 : 0;
    const nowX = right - forecastWidth;
    const historyWidth = nowX - left;
    const x = (time) => time <= now
      ? left + (time - start) / historySpan * historyWidth
      : nowX + (time - now) / forecastSpan * forecastWidth;
    const seamTime = timeLabel(now, now % 60 !== 0);
    const seamTimeWidth = context.measureText(seamTime).width;
    const historyY = priceY(historyDomain, top, priceBottom);
    const forecastY = target ? priceY(forecastDomain, top, priceBottom) : null;
    const currentY = historyY(price);
    const targetY = target ? forecastY(target.price) : null;
    const seamTitle = observed ? 'PINNED' : 'NOW';
    const seamWidth = Math.max(34, Math.ceil(context.measureText(seamTitle).width) + 12);
    const seamSpace = seamWidth / 2 + 6;
    const historyTitleFits = context.measureText('BTC PRICE').width + seamSpace <= historyWidth;
    const [longTitle, shortTitle] = data.banded ? ['LIKELY RANGE · GHOST', 'LIKELY RANGE'] : ['GHOST · ZOOMED', 'GHOST'];
    const forecastTitle = context.measureText(longTitle).width + seamSpace <= forecastWidth ? longTitle : shortTitle;
    const forecastTitleFits = context.measureText(forecastTitle).width + seamSpace <= forecastWidth;

    if (target) {
      context.fillStyle = 'rgba(176, 155, 238, 0.045)';
      context.fillRect(nowX, top, forecastWidth, priceBottom - top);
    }
    drawPriceAxis(historyDomain, historyY, { left, right: nowX }, {
      x: left - 6, align: 'right', tagY: currentY, size, tickCount: compact ? 4 : 5,
    });
    if (target) {
      drawPriceAxis(forecastDomain, forecastY, { left: nowX, right }, {
        x: right + 6, align: 'left', tagY: targetY, size, tickCount: compact ? 4 : 5,
      });
    }

    const clockStep = timeStep(historySpan, historyWidth, compact ? 55 : 72);
    let historyLabelDrawn = false;
    for (let time = Math.ceil(start / clockStep) * clockStep; time < now; time += clockStep) {
      const level = x(time);
      const labelX = Math.max(left + 12, level);
      if (nowX - labelX < (seamTimeWidth + 5 * size * 0.6) / 2 + 6) continue;
      line(level, top, level, bottom, palette.grid);
      label(timeLabel(time), labelX, bottom + 12, { align: 'center', size });
      historyLabelDrawn = true;
    }
    if (!historyLabelDrawn && historyWidth >= 52) {
      label(timeLabel(start), left + 12, bottom + 12, { align: 'center', size });
    }
    if (target) {
      const step = timeStep(forecastSpan, forecastWidth, compact ? 32 : 48);
      for (let elapsed = step; elapsed < forecastSpan; elapsed += step) {
        const level = x(now + elapsed);
        if (level - nowX < seamTimeWidth / 2 + 18 || right - level < 27) continue;
        line(level, top, level, priceBottom, palette.grid);
        label(elapsedLabel(elapsed), level, bottom + 12, { align: 'center', size });
      }
      label(elapsedLabel(forecastSpan), right, bottom + 12, { align: 'center', color: palette.forecast, size });
    }

    line(left, bottom, nowX, bottom, palette.grid);
    line(left, volumeTop - 2, nowX, volumeTop - 2, palette.grid);
    line(left, top, left, bottom, palette.grid);
    if (target) {
      line(nowX, priceBottom, right, priceBottom, palette.grid);
      line(right, top, right, priceBottom, palette.grid);
    }
    line(left, currentY, observed ? nowX : right, currentY, palette.guide, [3, 5]);
    line(nowX, top, nowX, bottom, 'rgba(217, 217, 217, 0.36)', [3, 4]);

    context.save();
    context.beginPath();
    context.rect(left, top, historyWidth, bottom - top);
    context.clip();
    drawCandles(candles, x, historyY, historyWidth * data.candleSeconds / historySpan, top, volumeTop, bottom, compact);
    context.restore();
    if (target) {
      drawGhost(points, x, forecastY, top, priceBottom, data.banded);
      marker(right, targetY, 3.5, palette.forecast, palette.surface);
      if (observed) {
        line(nowX, currentY, right, currentY, palette.baseline, [5, 4]);
        drawActual(origin, observed, x, forecastY);
      }
      marker(nowX, currentY, 2.9, palette.forecast, palette.surface);
      pill(seamTitle, nowX - seamWidth / 2, 12, seamWidth, '#343434', palette.forecast, size);
      if (historyTitleFits) label('BTC PRICE', left, 12, { size, bold: true });
      if (forecastTitleFits) label(forecastTitle, right, 12, { align: 'right', color: palette.forecast, size, bold: true });
      pill(tagPrice(target.price), right + 4, targetY, forecastTagWidth, palette.forecast, '#252038', size);
    } else {
      label('BTC PRICE', left, 12, { size, bold: true });
    }
    label(seamTime, nowX, bottom + 12, { align: 'center', color: palette.light, size });
    pill(tagPrice(price), left - historyTagWidth - 4, currentY, historyTagWidth, '#414141', palette.light, size);

    const future = target ? points.map(({ time }) => futureSample(points, observed, time)) : [];
    if (observed?.live && !future.some((sample) => sample.time === observed.live.time)) {
      future.push(futureSample(points, observed, observed.live.time));
      future.sort((a, b) => a.time - b.time);
    }
    samples = [...candles.filter(({ time }) => !target || time < now), ...future];
    if (!samples.length || (!pointer && !selection)) return;
    let sample;
    let history;
    let cursorX;
    if (!pointer) {
      const candidates = samples.filter((item) => Boolean(item.candle) === selection.history);
      const available = candidates.length ? candidates : samples;
      sample = available[nearestIndex(available, selection.time)];
      history = Boolean(sample.candle);
      cursorX = x(sample.time);
    } else {
      if (pointer.x < left || pointer.x > right || pointer.y < top || pointer.y > bottom) {
        resetDescription();
        return;
      }
      history = !target || pointer.x < nowX;
      const time = history
        ? start + (pointer.x - left) / historyWidth * historySpan
        : now + (pointer.x - nowX) / forecastWidth * forecastSpan;
      sample = history ? candles[nearestIndex(candles, time)] : futureSample(points, observed, time);
      cursorX = sample?.point ? x(sample.time) : pointer.x;
    }
    const paneLeft = history ? left : nowX;
    const paneRight = history ? nowX : right;
    line(cursorX, top, cursorX, history ? bottom : priceBottom, 'rgba(235, 235, 235, 0.52)', [3, 3]);
    const y = history ? historyY : forecastY;
    let cursorDescription = '';
    if (pointer && pointer.y <= priceBottom) {
      const domain = history ? historyDomain : forecastDomain;
      const value = exactPrice(priceAtY(domain, top, priceBottom, pointer.y));
      context.font = `600 ${size}px ${font}`;
      const chipWidth = Math.ceil(context.measureText(value).width) + 8;
      const chipX = history ? Math.max(1, paneLeft - chipWidth - 4) : Math.min(width - chipWidth - 1, paneRight + 4);
      line(paneLeft, pointer.y, paneRight, pointer.y, 'rgba(235, 235, 235, 0.32)', [3, 4]);
      pill(value, chipX, pointer.y, chipWidth, '#5b5867', palette.light, size);
      cursorDescription = ` Cursor price ${value}.`;
    }
    canvas.setAttribute('aria-description', (describe(sample) + cursorDescription).trim());
    if (!sample) return;
    const sampleX = x(sample.time);
    const plotted = sample.candle?.close ?? sample.point.price;
    const primaryY = y(sample.actual?.price ?? plotted);
    if (!pointer) {
      line(paneLeft, primaryY, paneRight, primaryY, 'rgba(235, 235, 235, 0.32)', [3, 4]);
    }
    marker(sampleX, y(plotted), 3, history ? palette.light : palette.forecast, palette.surface);
    if (sample.actual && Math.abs(y(plotted) - primaryY) > 3) {
      marker(sampleX, primaryY, 3.5, palette.actual, palette.surface);
    }
    drawTooltip(sample, sampleX, primaryY, width, height);
  }

  function pointAt(event) {
    selection = null;
    const bounds = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    schedule();
  }

  function resetDescription() {
    if (initialDescription === null) canvas.removeAttribute('aria-description');
    else canvas.setAttribute('aria-description', initialDescription);
  }

  function clearSelection() {
    pointer = null;
    selection = null;
    resetDescription();
    schedule();
  }

  function pointerLeave(event) {
    if (event.pointerType !== 'touch') clearSelection();
  }

  function navigate(event) {
    if (event.key === 'Escape') {
      clearSelection();
      return;
    }
    if (!samples.length || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    pointer = null;
    const recentCandle = samples.findLast((sample) => sample.candle) ?? samples[0];
    const previous = nearestIndex(samples, selection?.time ?? recentCandle.time);
    const index = Math.max(0, Math.min(samples.length - 1, previous + (event.key === 'ArrowLeft' ? -1 : 1)));
    const sample = samples[index];
    selection = { time: sample.time, history: Boolean(sample.candle) };
    canvas.setAttribute('aria-description', describe(sample));
    schedule();
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(canvas);
  window.addEventListener('resize', schedule);
  canvas.addEventListener('pointermove', pointAt);
  canvas.addEventListener('pointerdown', pointAt);
  canvas.addEventListener('pointerleave', pointerLeave);
  canvas.addEventListener('pointercancel', clearSelection);
  canvas.addEventListener('keydown', navigate);
  canvas.addEventListener('blur', clearSelection);
  schedule();

  return {
    update({
      candles = [], points = [], price, quoteAt, historyHours = 8,
      candleSeconds = 300, historySeconds = historyHours * 3600,
      comparison = null, banded = false,
    }) {
      if (Boolean(comparison) !== Boolean(data.comparison) || comparison?.id !== data.comparison?.id ||
          candleSeconds !== data.candleSeconds || historySeconds !== data.historySeconds) clearSelection();
      data = { candles, points, price, quoteAt, candleSeconds, historySeconds, comparison, banded };
      schedule();
    },
    destroy() {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      canvas.removeEventListener('pointermove', pointAt);
      canvas.removeEventListener('pointerdown', pointAt);
      canvas.removeEventListener('pointerleave', pointerLeave);
      canvas.removeEventListener('pointercancel', clearSelection);
      canvas.removeEventListener('keydown', navigate);
      canvas.removeEventListener('blur', clearSelection);
      clearSelection();
      if (frame !== null) cancelAnimationFrame(frame);
    },
  };
}
