# Hemi Bitcoin

A live dashboard that forecasts the Bitcoin price 1, 2, 4 and 8 hours ahead, then checks each forecast against what really happened.

**[Open the live dashboard](https://hemi.go.altare.global/)**

![Hemi dashboard with sample data](docs/dashboard-demo.png)

*Shown with sample data.*

## How well does it work?

So far the forecasts do no better than assuming the price stays the same. On December 29, 2026, the live 1-hour view showed:

| Measure | Hemi | Assuming no change |
| --- | --- | --- |
| Average error on 64 scored live forecasts | 0.378% | 0.378% |
| Correct direction in historical replays | 48% | n/a |

The dashboard shows "No signal" until the forecasts beat that simple baseline. Saving every forecast and scoring it in public is the point of the project. This is not investment advice.

## Run locally

Use Node.js 22 or newer and run `npm start`. Open [Hemi](http://127.0.0.1:4173). Run `DEMO=1 npm start` for isolated sample data.

Choose 1h, 2h, 4h, or 8h to update the chart and forecast together. Market data comes from Coinbase, with Kraken as a fallback. [Coinbase candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) · [Kraken candles](https://docs.kraken.com/api-reference/market-data/get-ohlc-data)

## Host on Altare

GitHub Actions tests and publishes the Linux image at `ghcr.io/hanshalili/hemi-bitcoin:latest` from `main`. In Altare, create a Docker App on the Always Free plan using that image. Set the port to `4173` and the Data folder to `/data`. Hemi saves its candle archive and forecast results under `/data/hemi` so they survive app restarts and image updates. Enable automatic image updates to deploy subsequent builds from GitHub. [Altare Docker Apps](https://docs.altare.gg/apps/docker)

Open the app’s public HTTPS address. Check `/healthz`, confirm the market feed shows a fresh quote, and check Tracking after a five-minute candle closes. The cloud app builds its own history and runs the forecast and outcome tracker in the background. The optional Apple Silicon MLX trainer runs locally.

## Host on Render

The [Render Blueprint](render.yaml) deploys a single Node web service from GitHub and mounts a 1 GB persistent disk. The service collects live prices and settles tracked forecasts in the background. It stores the candle archive and result ledgers under `HEMI_DATA_DIR` so they survive a restart. The cloud service builds its own archive and starts its own tracking history on first deploy. Its public URL appears in the Render dashboard. [Deploy on Render](https://render.com/deploy?repo=https://github.com/hanshalili/hemi-bitcoin) · [Render persistent disks](https://render.com/docs/disks)

The Blueprint uses the paid 0.5 CPU, 512 MB plan for continuous operation. The Node forecast and tracking run on Render. The optional Apple Silicon MLX trainer runs locally. To verify the cloud service, check `/healthz` and open the dashboard until it displays live pricing and an active forecast in Tracking mode. Render keeps the disk attached during a code rollback. [Render pricing](https://render.com/pricing) · [Deploy rollback](https://render.com/docs/rollbacks)

## Forecasts and training

Hemi keeps a rolling local archive of up to 30 days of five-minute Coinbase candles. It compares recent price patterns, volatility, range, and volume with earlier chart segments from the same exchange. The Ghost can blend those paths with matches based on volume-weighted returns and changes in momentum. For each horizon, it selects the blend using earlier replay windows and measures intermediate price and endpoint errors on later windows. In the Ghost chart, the zoomed price axis on the right shows the projected five-minute path. The summary below shows the scenario range and the projected move in each half of the horizon. [Rolling-origin evaluation](https://otexts.com/fpp3/toolbox.html#time-series-cross-validation) · [Damped trend](https://otexts.com/fpp3/holt.html)

The Model monitor shows replay performance and live mean absolute error against an unchanged-price baseline. Live validation uses forecasts from the current model version and exchange. A directional call requires a large projected move, historical agreement, and at least 24 nonoverlapping live outcomes with an error at least 3% below flat. Each direction also needs enough accurate large-move calls.

The Ghost chart opens in Live forecast mode and shows the latest exchange quote time. Hemi freezes one path per timeframe in the background. In Tracking mode, actual prices appear as same-exchange five-minute candles close at the plotted times. Hover or tap to inspect Ghost and actual prices at one timestamp. The chart labels values between observed closes as interpolated. The dashed flat baseline holds the price at capture, and the dashed live quote updates between scored closes. The comparison reports average dollar error across matched closes and error at the final close. It checks turns using consecutive 15-minute moves of at least 0.05% in opposite directions. Use Last result to review a previous path. Tracking runs while the server is up and resumes from `.signal/ghost-paths.json`.

The 1h outlook shows the Ghost price target, projected 15-minute return, and expected realized volatility over the hour. The momentum and volatility models use completed five-minute candles. Hemi selects models on earlier windows and reports mean absolute error on later windows against flat momentum and last-hour volatility. Volatility is the square root of the sum of squared five-minute log returns, shown in nonannualized percent. A 1h pin with an outlook scores momentum after the 15-minute close and volatility once all 12 closes are available. [Realized volatility](https://www.nber.org/system/files/working_papers/w8160/w8160.pdf)

Run `node scripts/watch-ghost.mjs --name my-comparison --source coinbase` to pin a live forecast for each window. The watcher compares the pinned target and starting price with the exact same-exchange candle close. Reuse the same name to resume the comparison. The report is saved to `.signal/ghost-comparisons/<name>/report.md`.

For the local SmolLM2 adapter on Apple Silicon, prepare the runtime once with Python 3.13.

```sh
python3.13 -m venv .signal/llm-venv
.signal/llm-venv/bin/python -m pip install -r training/requirements.txt
.signal/llm-venv/bin/python training/llm_worker.py prepare
```

`npm start` enables the trainer. It reconstructs hourly-window forecasts from historical candles and fits on those examples plus settled live outcomes. Each batch of four newly settled hourly-window outcomes can trigger another fit. A larger archive can trigger a fit as well. A candidate needs later, held-out outcomes to qualify for live signal confirmation. The Ghost and live market feed keep updating during a fit. Model artifacts and previous observations stay in `.signal/`. Use `HEMI_LLM=0` to pause training. [MLX LM fine-tuning](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md)

## Sentiment

Publisher news needs no credentials. To enable Reddit or X, copy `.env.example` to `.env` and add server-side provider access.

| Feed | Settings |
| --- | --- |
| Reddit | `REDDIT_ACCESS_TOKEN` or approved `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET`. Set `REDDIT_USER_AGENT` to identify the app. |
| X | `X_BEARER_TOKEN` with recent post search access. Polling uses the app's API allowance. |

[Reddit Data API](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) · [X recent search](https://docs.x.com/x-api/posts/search-recent-posts)
