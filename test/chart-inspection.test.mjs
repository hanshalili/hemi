import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMarketChart } from '../public/chart.js';

function chartFixture(t) {
  const events = new Map();
  const attributes = new Map();
  const paths = [];
  let path = [];
  let frame;
  const context = new Proxy({
    beginPath() { path = []; },
    moveTo(x, y) { path.push({ x, y }); },
    lineTo(x, y) { path.push({ x, y }); },
    stroke() { paths.push({ color: this.strokeStyle, points: path }); },
    measureText: (text) => ({ width: text.length * 6 }),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (object, key) => object[key] ?? (() => {}) });
  const canvas = {
    getContext: () => context,
    getBoundingClientRect: () => ({ width: 640, height: 320, left: 0, top: 0 }),
    getAttribute: (key) => attributes.get(key) ?? null,
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: (key) => attributes.delete(key),
    addEventListener: (key, callback) => events.set(key, callback),
    removeEventListener: (key) => events.delete(key),
  };
  const globals = {
    window: { addEventListener() {}, removeEventListener() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    devicePixelRatio: 1,
    requestAnimationFrame: (callback) => { frame = callback; return 1; },
    cancelAnimationFrame: () => { frame = null; },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  const chart = createMarketChart(canvas);
  const draw = () => { paths.length = 0; frame(); };
  return {
    chart, paths, draw,
    hover: (x, y) => {
      events.get('pointermove')({ clientX: x, clientY: y });
      draw();
      return canvas.getAttribute('aria-description');
    },
  };
}

test('chart inspection aligns pinned forecast values with closes and the live quote at the selected time', (t) => {
  const { chart, draw, paths, hover } = chartFixture(t);
  const origin = 1_800_000_000;
  const quoteAt = origin + 161;
  const points = [100.12, 112.34, 122.34, 132.34, 142.34].map((price, index) => ({
    time: origin + index * 300, price, low: price - 3, high: price + 3,
  }));
  chart.update({
    candles: [{ time: origin - 300, closeTime: origin, open: 96.2, high: 105.3, low: 95.25, close: 99.89, volume: 1 }],
    points, quoteAt, price: points[0].price,
    comparison: {
      id: 'aligned',
      quoteAt,
      actual: [{ time: origin + 300, price: 114.54 }, { time: origin + 900, price: 139.99 }],
      live: { time: origin + 960, price: 143.78 },
    },
  });
  draw();
  const ghost = paths.find(({ color }) => color === '#dedbff').points;
  const actual = paths.find(({ color }) => color === '#6ee7c0').points;
  assert.equal(ghost[0].x, actual[0].x);
  assert.equal(ghost[0].y, actual[0].y);
  assert.equal(ghost[1].x, actual[1].x);
  assert.ok(actual[1].y < ghost[1].y);
  assert.match(hover(ghost[1].x, ghost[1].y), /Projected price \$112\.34\. Actual close \$114\.54\. Ghost error \$2\.20\./);
  assert.match(hover((ghost[0].x + ghost[1].x) / 2, (ghost[0].y + ghost[1].y) / 2),
    /Projected price \$106\.23\. Actual \(interp\.\) \$107\.33\..*Cursor price \$106\.23\./);
  assert.doesNotMatch(hover(ghost[2].x, ghost[2].y), /Actual|Live quote/);
  assert.match(hover(ghost[3].x + (ghost[4].x - ghost[3].x) / 5, ghost[3].y),
    /Projected price \$134\.34\. Live quote \$143\.78\./);
  chart.destroy();
});
