"""Fit and test Hemi's range model on public five-minute Bitcoin candles.

    python research/train.py download   # about 25 MB from Binance's public archive
    python research/train.py            # fit, test, write lib/range-model.json

2023 and 2024 fit the models and 2025 was used to choose their settings. They
are then refitted on 2023 to 2025 and scored on 2026.
"""
import argparse
import datetime as dt
import hashlib
import json
import pathlib
import urllib.request
import zipfile

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent
DATA = ROOT / 'data'
ARCHIVE = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/spot'
LAST_DAY = dt.date(2026, 12, 28)
BAR = 300
HORIZONS = {'1h': 12, '2h': 24, '4h': 48, '8h': 96}
VOL_WINDOWS = [3, 12, 48, 288, 2016]
RANGE_WINDOWS = [3, 12, 48]
MOVE_WINDOWS = [1, 3, 6, 12, 24, 48, 96, 288, 2016]
FLOOR = 1e-4
COVERAGE = 0.8
RIDGE_VOL = 1e-4
RIDGE_MOVE = 0.05


def files():
    names = [f'monthly/klines/BTCUSDT/5m/BTCUSDT-5m-{y}-{m:02}.zip' for y in range(2023, 2027)
             for m in range(1, 13) if (y, m) < (LAST_DAY.year, LAST_DAY.month)]
    return names + [f'daily/klines/BTCUSDT/5m/BTCUSDT-5m-{LAST_DAY:%Y-%m}-{d:02}.zip' for d in range(1, LAST_DAY.day + 1)]


def download():
    DATA.mkdir(exist_ok=True)
    for name in files():
        path = DATA / name.rsplit('/', 1)[1]
        if path.exists():
            continue
        body = urllib.request.urlopen(f'{ARCHIVE}/{name}', timeout=60).read()
        expected = urllib.request.urlopen(f'{ARCHIVE}/{name}.CHECKSUM', timeout=60).read().split()[0].decode()
        if hashlib.sha256(body).hexdigest() != expected:
            raise ValueError(f'Checksum mismatch: {name}')
        path.write_bytes(body)


def load():
    frames = []
    for name in files():
        with zipfile.ZipFile(DATA / name.rsplit('/', 1)[1]) as archive:
            frame = pd.read_csv(archive.open(archive.namelist()[0]), header=None, usecols=range(5))
        frames.append(frame[pd.to_numeric(frame[0], errors='coerce').notna()].astype(float))
    bars = pd.concat(frames)
    bars.columns = ['time', 'open', 'high', 'low', 'close']
    # The archive switched from milliseconds to microseconds in 2025.
    bars['time'] = np.where(bars.time > 1e14, bars.time / 1e6, bars.time / 1e3).astype(int)
    bars = bars.drop_duplicates('time').set_index('time').sort_index()
    return bars.reindex(np.arange(bars.index[0], bars.index[-1] + BAR, BAR))


def clock(origin, steps):
    """Time of day at the origin and the share of the window that falls on a weekend."""
    angle = 2 * np.pi * (origin % 86400) / 86400
    offsets = np.arange(steps) * BAR
    weekday = ((origin[:, None] + offsets) // 86400 + 3) % 7  # Monday is 0.
    weekend = (weekday >= 5).mean(axis=1)
    waves = [wave(k * angle) for k in (1, 2, 3) for wave in (np.sin, np.cos)]
    return waves + [weekend, weekend * np.sin(angle), weekend * np.cos(angle)]


def build(bars):
    logs = np.log(bars.close)
    squared = logs.diff() ** 2
    parkinson = np.log(bars.high / bars.low) ** 2 / (4 * np.log(2))
    hourly = lambda series, width: np.sqrt(12 * series.rolling(width).mean()).to_numpy()
    volatility = {width: hourly(squared, width) for width in VOL_WINDOWS}
    origin = bars.index.to_numpy() + BAR
    recent = [np.log(volatility[w] + FLOOR) for w in VOL_WINDOWS] + \
             [np.log(hourly(parkinson, w) + FLOOR) for w in RANGE_WINDOWS]
    scale = volatility[48]
    angle = 2 * np.pi * (origin % 86400) / 86400
    moves = np.c_[tuple(np.clip(logs.diff(w).to_numpy() / (scale * np.sqrt(w / 12) + 1e-9), -4, 4)
                        for w in MOVE_WINDOWS) + (np.sin(angle), np.cos(angle))]
    out = {}
    for name, steps in HORIZONS.items():
        out[name] = {
            'x_vol': np.c_[tuple(recent + clock(origin, steps))], 'x_move': moves,
            'volatility': np.sqrt(squared.rolling(steps).sum().shift(-steps)).to_numpy(),
            'move': (logs.shift(-steps) - logs).to_numpy(), 'scale': scale * np.sqrt(steps / 12) + 1e-9,
            'last_hour': volatility[12] * np.sqrt(steps / 12),
        }
        row = out[name]
        row['ok'] = np.isfinite(np.c_[row['x_vol'], moves, row['volatility'], row['move'], row['scale']]).all(axis=1)
    return origin, out


def ridge(x, y, penalty):
    mean, spread = x.mean(axis=0), x.std(axis=0) + 1e-12
    z = np.c_[np.ones(len(x)), (x - mean) / spread]
    gram = z.T @ z
    gram[1:, 1:] += penalty * len(x) * np.eye(x.shape[1])
    weights = np.linalg.solve(gram, z.T @ y)
    slopes = weights[1:] / spread
    return np.r_[weights[0] - slopes @ mean, slopes]


apply = lambda weights, x: weights[0] + x @ weights[1:]


def fit(row, rows):
    vol = ridge(row['x_vol'][rows], np.log(row['volatility'][rows] + FLOOR), RIDGE_VOL)
    move = ridge(row['x_move'][rows], np.clip(row['move'][rows] / row['scale'][rows], -4, 4), RIDGE_MOVE)
    predicted = np.exp(apply(vol, row['x_vol'][rows])) - FLOOR
    radius = np.quantile(np.abs(row['move'][rows]) / predicted, COVERAGE)
    return vol, move, radius


def gain(error, baseline, days, draws=1000):
    """Percent improvement in mean absolute error with a 95% interval that resamples whole weeks."""
    week = (days // 7).astype(int)
    week -= week.min()
    a, b = np.bincount(week, error), np.bincount(week, baseline)
    picks = np.random.default_rng(7).integers(0, len(a), (draws, len(a)))
    sampled = 100 * (1 - a[picks].sum(axis=1) / b[picks].sum(axis=1))
    return [round(float(v), 2) for v in (100 * (1 - error.sum() / baseline.sum()), *np.percentile(sampled, [2.5, 97.5]))]


def interval_score(actual, low, high):
    """Winkler score: width plus a penalty for each miss. Lower is better."""
    miss = np.maximum(low - actual, 0) + np.maximum(actual - high, 0)
    return (high - low) + 2 / (1 - COVERAGE) * miss


def score(row, rows, origin, model, history):
    vol, move, radius = model
    days = origin[rows] / 86400
    actual, truth = row['move'][rows], row['volatility'][rows]
    predicted = np.exp(apply(vol, row['x_vol'][rows])) - FLOOR
    drift = apply(move, row['x_move'][rows]) * row['scale'][rows]
    width = radius * predicted
    # A fair simple range: last hour's volatility, widened to the same coverage on the fitting years.
    simple = np.quantile(np.abs(row['move'][history]) / (row['last_hour'][history] + FLOOR), COVERAGE) * (row['last_hour'][rows] + FLOOR)
    pct = lambda values: round(float(100 * np.mean(values)), 4)
    return {
        'forecasts': int(rows.sum()),
        'volatility': {'error': pct(np.abs(predicted - truth)), 'lastHourError': pct(np.abs(row['last_hour'][rows] - truth)),
                       'gain': gain(np.abs(predicted - truth), np.abs(row['last_hour'][rows] - truth), days)},
        'range': {'coverage': pct(np.abs(actual) <= width), 'width': pct(2 * width), 'simpleCoverage': pct(np.abs(actual) <= simple),
                  'simpleWidth': pct(2 * simple),
                  'gain': gain(interval_score(actual, -width, width), interval_score(actual, -simple, simple), days)},
        'move': {'error': pct(np.abs(drift - actual)), 'noChangeError': pct(np.abs(actual)),
                 'direction': pct(np.sign(drift) == np.sign(actual)),
                 'gain': gain(np.abs(drift - actual), np.abs(actual), days)},
    }


def write_fixture(bars, rows, model):
    """Save one real week and this script's answers so the JavaScript version can be checked against them."""
    end = len(bars) - 200
    sample = bars.iloc[end - 2016:end + 1]
    expected = {name: float(np.exp(apply(np.array(model[name]['weights']), row['x_vol'][end])) - FLOOR)
                for name, row in rows.items()}
    (ROOT.parent / 'test' / 'fixtures').mkdir(exist_ok=True)
    (ROOT.parent / 'test' / 'fixtures' / 'range-model.json').write_text(json.dumps({
        'start': int(sample.index[0]), 'bars': sample[['high', 'low', 'close']].to_numpy().tolist(),
        'volatility': expected}) + '\n')


def main():
    bars = load()
    origin, rows = build(bars)
    year = pd.to_datetime(origin, unit='s').year.to_numpy()
    hourly = origin % 3600 == 0
    # Drop the last eight hours of each fitting period so its outcomes end before scoring begins.
    before = lambda y: origin + 8 * 3600 <= dt.datetime(y, 1, 1, tzinfo=dt.timezone.utc).timestamp()
    report, model = {}, {}
    for name, row in rows.items():
        early, late = row['ok'] & hourly & before(2025), row['ok'] & hourly & before(2026)
        report[name] = {'validation2025': score(row, row['ok'] & hourly & (year == 2025), origin, fit(row, early), early)}
        fitted = fit(row, late)
        report[name]['test2026'] = score(row, row['ok'] & hourly & (year == 2026), origin, fitted, late)
        # Direction is scored but never exported: its small 2025 edge was gone in 2026.
        model[name] = {'steps': HORIZONS[name], 'weights': fitted[0].tolist(), 'radius': float(fitted[2])}
    (ROOT / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    write_fixture(bars, rows, model)
    (ROOT.parent / 'lib' / 'range-model.json').write_text(json.dumps({
        'version': 'range-v1', 'trainedThrough': '2025-12-31', 'coverage': COVERAGE, 'horizons': model}, indent=1) + '\n')
    for name, entry in report.items():
        for split, result in entry.items():
            print(name, split, json.dumps(result))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', nargs='?', choices=['download'])
    download() if parser.parse_args().command == 'download' else main()
