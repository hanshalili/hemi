# Code map

One line on what every file in `companion/` is for. Read [the README](../README.md) first for what Hemi does, and [the architecture](architecture.md) for why it is built this way.

When you add, rename or remove a file, update this page in the same change.

## The big picture

Hemi has two halves that do the same job in two places, and a third that is just starting.

- **The Python program** (`src/hemi/*.py`) runs on a Mac. It listens through the Mac's microphone, follows a group's ideas and builds apps.
- **The website** (`src/hemi/site/`) is what people see at [hemi.computer](https://hemi.computer). Online, the browser does the listening by itself. On a Mac, the Python program serves the same page and does the listening for it.
- **The iPhone app** (`ios/`) shows the website's app page inside a real app and gives it better ears: two larger models that run on the iPhone, written in Swift.

Sound moves through Hemi in this order. Each step is one or two files.

```
microphone → words → who spoke → may we keep it? → how much does it matter? → act
 audio.py    local_speech.py     identity/         consent.py                 triage.py    actions.py
             listening.py        speakers.py                                               workshop.py
```

## Folders

| Folder | What is in it |
| --- | --- |
| `src/hemi/` | The Python program. |
| `src/hemi/identity/` | Telling voices apart, in Python. |
| `src/hemi/site/` | The website. Every file in this folder is published as it is, so keep notes and drafts out of it. |
| `tests/` | Quick checks that run on every change, on GitHub too. They use invented data and stand-ins for the models. |
| `evals/` | Slower measurements with real models or a real browser: how accurate, how fast, how safe. Run by hand. |
| `ios/` | The iPhone app. Open `ios/Hemi.xcodeproj` in Xcode. Its own [README](../ios/README.md) has the steps. |
| `docs/` | This page, the architecture and the logo (`hemi.svg`). |
| `data/` | Not in the repository. Real recordings and builds on the owner's machine. Never read or commit it. |

## The Python program, `src/hemi/`

### Hearing

| File | What it does |
| --- | --- |
| `audio.py` | Where sound comes from: the microphone or a WAV file, in small timed pieces. |
| `local_speech.py` | Finds speech in the sound and turns it into text, on this computer (Silero VAD and Parakeet through sherpa-onnx). |
| `listening.py` | Joins the two above: cuts sound at pauses, asks who spoke, and gives out finished lines grouped into conversations. |

### Who is talking

| File | What it does |
| --- | --- |
| `speakers.py` | The shape any speaker recogniser must have, and a stand-in that names nobody. |
| `identity/voiceprint.py` | How a voice is described as numbers (a voiceprint), and who may have one. |
| `identity/tracker.py` | Follows each voice through one conversation and names the ones Hemi knows. The browser has a copy in `site/voice-tracker.js`, and the two must change together. |

### Rules

| File | What it does |
| --- | --- |
| `models.py` | The data every step shares, such as an `Utterance` (one thing one person said). |
| `consent.py` | Decides what Hemi may keep, person by person. |
| `triage.py` | Turns facts about a conversation into how much it matters. |
| `actions.py` | Decides whether Hemi may do something, given what it is and who asked. |

### Building an app from a group's ideas

| File | What it does |
| --- | --- |
| `brainstorm.py` | Keeps the list of ideas, who raised each one, and decides when the plan has settled. |
| `workshop.py` | Runs a whole session: follow the ideas, ask the owner, build, then patch in what people add. |
| `prompts.py` | The prompts Hemi writes for itself from the idea list. |
| `app.py` | The one-page app Hemi makes, sealed so it can reach nothing else. |
| `project.py` | Saves every version of a build in a folder, with a way back. |
| `claude.py` | Asks Claude through the paid API. |
| `claude_code.py` | Asks Claude through the Claude Code program and the owner's plan. This is the default. |
| `replay.py` | Plays a typed conversation as if Hemi had heard it. Used for trying things and for measuring. |

### Ways in

| File | What it does |
| --- | --- |
| `cli.py` | The `hemi` command: `hemi listen`, `hemi build`, `hemi web`. |
| `web.py` | Serves the website on this Mac only and connects it to the microphone. |
| `web_builds.py` | Builds an app from a conversation typed into the website on the Mac. |

## The website, `src/hemi/site/`

Plain HTML, CSS and JavaScript. There is no build step: what is in the folder is what the browser gets.

### Pages

| File | What it does |
| --- | --- |
| `index.html`, `intro.css`, `intro.js` | **Home**, the front page that introduces Hemi and the accessory. |
| `app.html`, `hemi.css`, `hemi.js` | **App**, where Hemi listens and shows conversations. `hemi.js` draws the page and is the largest file here. |
| `bar.css`, `bar.js` | The top bar both pages share, and the fast switch between them. |
| `accessory.html` | A small page that sends old links on to Home. |
| `hemi.svg`, `hemi-icon.png`, `hemi-touch.png` | The logo, as a tab icon and a phone home-screen icon. |
| `hemi-card.png` | The picture shown when a link to the site is shared in a chat. |
| `_headers` | Tells Cloudflare how long a browser may reuse a file. |

### What the app is made of

| File | What it does |
| --- | --- |
| `library.js` | The conversations the page knows, the choice to keep them in this browser, and the Hand off prompt. |
| `notes.js` | What Hemi works out while it listens: ideas, who raised them and open questions, found with plain rules. |
| `projects.js` | The example projects in the sidebar, their icons and versions. |
| `choices.js` | What the menus under the typing box offer: model, effort, mode and which AI to hand off to. |
| `chime.js` | The soft sounds when a mode turns on or off, made from plain tones. |

### Listening in the browser

| File | What it does |
| --- | --- |
| `browser.js` | Opens the microphone and passes sound to the worker below. Used only online. |
| `capture.js` | Runs on the browser's sound thread and hands sound on in small pieces. |
| `speech-worker.js` | Turns sound into words inside the browser, away from the page, so the page stays smooth. With "Better words from the cloud" on, it sends each stretch of speech to the server below for its words instead. |

### The small server, `src/hemi/cloud/`

Runs on Cloudflare and answers only addresses under `/api/`. It stores nothing anyone said.

| File | What it does |
| --- | --- |
| `worker.js` | The front door: sends each `/api/` address to its file and gives it the day's budget. |
| `budget.js` | The hard stop. Counts the AI work done today and refuses more once the free daily amount is used. |
| `visitors.js` | Lets only Hemi's own pages ask, and counts a visitor without remembering their address. |
| `words.js` | `/api/words`: turns a stretch of speech into words with Whisper. Used only when someone switched on "Better words from the cloud". |
| `think.js` | `/api/think`: where Hemi's thinking models will answer. Not connected yet. |

### Who is talking, in the browser

| File | What it does |
| --- | --- |
| `voices.js`, `voices.css` | The Voices window: add a person's voice sample or delete it. |
| `voiceprints.js` | Keeps voiceprints in this browser, encrypted, and nowhere else. |
| `voice-ears.js` | Loads the voice model and describes a voice with it. |
| `voice-model.js` | Prepares sound for the voice model, the same way the Python program does. |
| `voice-tracker.js` | The JavaScript copy of `identity/tracker.py`. |

## The iPhone app, `ios/`

Swift. `Hemi/` is the app and `HemiCore/` is the part with the rules, kept apart so it can be tested without an iPhone: run `swift test` inside `ios/HemiCore`.

| File | What it does |
| --- | --- |
| `README.md` | How to put the app on an iPhone, and what it does and does not do yet. |
| `Hemi.xcodeproj` | The Xcode project. It builds every file in `Hemi/` without listing them, so a new file needs no change here. |
| `get-models.sh` | Xcode runs it on every build. It copies the web app's pages into the app, and downloads the two models to a `Models` folder on the Mac and packs them in too. The folder is never committed. |
| `Hemi/HemiApp.swift` | Where the app starts. |
| `Hemi/WebScreen.swift` | The whole screen: shows the web app's pages (`src/hemi/site/`, copied into the app) and swaps their ears for this iPhone's models. Also copy, share and links that leave the app. |
| `Hemi/ListenModel.swift` | Runs one listening session and tells the page what was heard, in the messages the web app's own ears use. |
| `Hemi/Microphone.swift` | Takes sound from the iPhone's microphone into memory. |
| `Hemi/Ears.swift` | Runs the speech model and the voice model through FluidAudio. The only file that knows about that library. |
| `Hemi/Assets.xcassets` | The app icon and its colours. |
| `HemiCore/Sources/HemiCore/Words.swift` | Joins the pieces the speech model gives out into whole words. |
| `HemiCore/Sources/HemiCore/SpeakerTimeline.swift` | Keeps what the voice model reports: which voice was talking at each moment. |
| `HemiCore/Sources/HemiCore/Transcript.swift` | Matches each word to a voice and builds the lines of who said what. Its thresholds are in `TranscriptRules`. |
| `HemiCore/Sources/HemiCore/Turns.swift` | Hands the transcript to the page as finished lines that never change afterwards. |
| `HemiCore/Tests/` | Tests for the four files above, with invented words and voices. |

## Tests, `tests/`

Each `test_<name>.py` checks the file of the same name in `src/hemi/`. Three are different:

| File | What it checks |
| --- | --- |
| `test_identity.py` | The Python voice tracker, with a pretend voice model. |
| `site_voices.test.mjs`, `test_site_voices.py` | The browser's copy of the voice tracker. The Python file runs the JavaScript one. |
| `cloud_words.test.mjs`, `test_cloud_words.py` | The server's hard stop and its words route, with a pretend model. The Python file runs the JavaScript one. |
| `test_private_commit_hook.py` | The guard in `.claude/hooks/` that stops private files from being committed. |

## Measurements, `evals/`

| Folder | What it measures |
| --- | --- |
| `evals/listening/` | How fast words appear (`latency.py`) and whether quiet voices survive (`quiet_speech.py`). |
| `evals/speakers/` | How often Hemi names the right person. Its own [README](../evals/speakers/README.md) has the results and what did not work. |
| `evals/builds/` | Whether Hemi follows a group's ideas (`reading.py`, costs money to run) and whether a built app is truly sealed (`sandbox.py`). `conversations/` holds four invented group talks. |
| `evals/site/` | The website in a real Chrome: what a visitor can do (`page.py`), how fast pages switch (`speed.py`), voice samples (`voices.py`), words from the cloud (`cloud.py`). |
| `evals/triage/` | Example conversations for ranking what matters (`cases.jsonl`). |

## Other files in `companion/`

| File | What it is |
| --- | --- |
| `CHANGELOG.md` | Every version of Hemi and what changed in it, with how version numbers work. |
| `versions.tsv` | Each version and the exact state of the code it bookmarks. GitHub reads it to make the tags and release pages. |
| `pyproject.toml`, `uv.lock` | The Python program's settings and the exact versions of what it depends on. |
| `wrangler.jsonc` | Tells Cloudflare which folder is the website, which file is the server, and what the server may use. |
| `Hemi.command` | Double-click on a Mac to start Hemi's site there. |
