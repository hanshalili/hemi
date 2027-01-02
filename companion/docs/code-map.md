# Code map

One line on what every file in `companion/` is for. Read [the front page](../../README.md) first for what Hemi does. [The architecture](architecture.md) says how the parts connect, and [the decisions](decisions.md) why they are built this way.

When you add, rename or remove a file, update this page in the same change.

## The big picture

Hemi has two halves that do the same job in two places.

- **The Python program** (`src/hemi/*.py`) runs on a Mac. It listens through the Mac's microphone, follows a group's ideas and builds apps.
- **The website** (`src/hemi/site/`) is what people see at [hemi.computer](https://hemi.computer). Online, the browser does the listening by itself. On a Mac, the Python program serves the same page and does the listening for it.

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
| `docs/` | This page, the [architecture](architecture.md), the [decisions](decisions.md), the [measurements](measurements.md), the logo (`hemi.svg`) and the front page's picture (`images/`). |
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
| `index.html`, `intro.css`, `intro.js` | **Home**, the front page that sells Hemi and says what works today and what is coming soon. `intro.js` runs what moves with the scroll: the talk that turns into a prompt, the features, the accessory coming apart and the example day. |
| `app.html`, `hemi.css`, `hemi.js` | **App**, where Hemi listens and shows conversations. `hemi.js` draws the page and is the largest file here. |
| `bar.css`, `bar.js` | The top bar both pages share, and the fast switch between them. |
| `accessory.html` | A small page that sends old links on to Home. |
| `hemi.svg`, `hemi-icon.png`, `hemi-touch.png` | The logo, as a tab icon and a phone home-screen icon. |
| `film.js` | Draws the pictures of the accessory that move with the scroll on Home. |
| `pictures/` | Those pictures, the close-ups, the side view and the scenes on Home. `-off` and `-on` are the same picture without and with Hemi's light. All show a design, not a finished product. |
| `hemi-card.png` | The picture shown when a link to the site is shared in a chat. |
| `_headers` | Tells Cloudflare how long a browser may reuse a file. |

### What the app is made of

| File | What it does |
| --- | --- |
| `library.js` | The conversations the page knows, saving one in this browser, and the prompt that needs no AI. |
| `projects.js` | What Hemi remembers about each project, read from the saved sessions that belong to it, and how to forget it. |
| `notes.js` | What Hemi works out on the device where no AI was asked: ideas, who raised them and open questions, found with plain rules. |
| `choices.js` | What Settings offers as the AI that prompts go to, with the link that opens it with the prompt in its box, and the menus for model, effort and mode, hidden until a model is connected. |
| `example.js` | The invented talk behind "Try an example", with its finished summary, next steps and prompt. |
| `chat.js` | The written chat: what goes along with a question, which parts of a long session are close to it, and changing the summary, steps or prompt with a way back. |
| `memory.js` | What Hemi remembers about the person who uses it, kept in this browser. Decides which fact is kept, which is asked about first, and which is never kept. |
| `memory-page.js` | The Memory window, and the lines under an answer that say what was remembered or forgotten. |
| `tools.js` | What Hemi can do for the person, and the rule on whether it may. An event or a message as data, the calendar file, and the links that open a calendar or a mail program. |
| `cards.js` | Draws an event, a reminder or a message as a card that can be changed and then opened in the person's own app. |
| `look-back.js` | Searches the person's earlier sessions, on the device, for what a question is about. |
| `match.js` | Finds which of many short texts fit a question best, by the words they share. |
| `draw.js` | The small pieces the other files draw the page with: a button, a symbol, an element. |
| `feel.js` | How the app answers a press or a finger: a button that swells when a copy worked, windows that grow from where they were opened, and the phone sidebar a finger can push away. |
| `action.js` | The link an iPhone's Action button opens, and the check that it was made in this browser. |
| `chime.js` | The soft sounds when a mode turns on or off, made from plain tones. |
| `claude.js` | The owner's switch that lets Claude write summaries, prompts and first versions. Shown only at `app?claude`. |
| `sum.js` | Asks the server for a summary after Stop, cleans up the transcript (no "um", misheard words put right, what was heard kept), and builds the ready prompt for each next step. |
| `first-version.js` | Asks the server for a first version of what people described, and shows the page it wrote in a closed box that can reach nothing. |
| `tidy.js` | Asks the server for a clear prompt, after the summary or when "Tidy with Hemi's AI" is pressed in the prompt's window, says when the free use starts again, and puts the words that were really said under it. |

### Listening in the browser

| File | What it does |
| --- | --- |
| `browser.js` | Opens the microphone, records, and passes sound to the worker below. Used only online. |
| `microphone.js` | What to tell someone when the microphone does not open, for each reason. |
| `recording.js` | Keeps the sound of a session on this device until its words are written down, then deletes it. |
| `cutting.js` | Decides where to cut a finished recording: at the quietest moments and where the voice changes, with long silences left out. |
| `capture.js` | Runs on the browser's sound thread and hands sound on in small pieces. |
| `speech-worker.js` | Turns sound into words inside the browser, away from the page, so the page stays smooth. It sends speech to the server below for its words: a rough first pass while people talk, and the whole recording after Stop. With "Keep sound on this device" on, it writes the words itself. |

### The small server, `src/hemi/cloud/`

Runs on Cloudflare and answers only addresses under `/api/`. It stores nothing anyone said.

| File | What it does |
| --- | --- |
| `worker.js` | The front door: sends each `/api/` address to its file and gives it the day's budget. |
| `budget.js` | The hard stop. Counts the AI work done today, says whether the free daily amount or credit pays for more, and refuses it at the limits. |
| `pay.js` | Makes the calls to the models that Cloudflare runs: counted first, and made a second time with credit when Cloudflare says that the free amount is gone. |
| `chat.js` | `/api/chat`: one answer from Hemi, about a new idea or about a session. Checks what the answer may change. |
| `tools.js` | The part of a chat answer that is an event, a reminder, a message, a search or something to remember: what the AI is told about it, and the checks on what it proposes. |
| `about.js` | `/api/about`: looks for what someone tells about themselves in a recording of one voice. The page asks them before it keeps any of it. |
| `visitors.js` | Lets only Hemi's own pages ask, and counts a visitor without remembering their address. |
| `words.js` | `/api/words`: turns a stretch of speech into words with Whisper. Not used when someone switched on "Keep sound on this device". |
| `think.js` | `/api/think`: where Hemi's thinking models will answer. Not connected yet. |
| `kinds.js` | The eight kinds of talk Hemi tells apart, with how to write a good prompt for each and an example. |
| `prompt.js` | `/api/prompt`: turns what someone said out loud into a clear prompt for the AI they use. Used after the summary, and by "Tidy with Hemi's AI" in the prompt's window. |
| `sum.js` | `/api/sum`: reads a session and answers with a summary, next steps, what was decided, what is still open, the project in it, if there is one, and words that were misheard. Used after Stop. |
| `build.js` | `/api/build`: writes a simple first version of that project as one web page. |
| `writer.js` | Chooses who writes a summary, a prompt or a first version: Claude for the owner, Gemma for everyone else and whenever Claude cannot. |
| `claude.js` | `/api/owner`, the check of the owner's code, and the call to Claude through Cloudflare, with what it costs. |
| `gemma.js` | Asks Gemma, an open model from Google that Cloudflare runs, and says what a call costs. |

### Who is talking, in the browser

| File | What it does |
| --- | --- |
| `voices.js`, `voices.css` | The Voices window: add a person's voice sample or delete it. |
| `voiceprints.js` | Keeps voiceprints in this browser, encrypted, and nowhere else. |
| `voice-ears.js` | Loads the voice model and describes a voice with it. |
| `voice-model.js` | Prepares sound for the voice model, the same way the Python program does. |
| `voice-tracker.js` | The JavaScript copy of `identity/tracker.py`. |

## Tests, `tests/`

Each `test_<name>.py` checks the file of the same name in `src/hemi/`. A few are different:

| File | What it checks |
| --- | --- |
| `test_identity.py` | The Python voice tracker, with a pretend voice model. |
| `site_voices.test.mjs`, `test_site_voices.py` | The browser's copy of the voice tracker. The Python file runs the JavaScript one. |
| `cloud_words.test.mjs`, `test_cloud_words.py` | The server's hard stop and its words route, with a pretend model. The Python file runs the JavaScript one. |
| `credit.test.mjs`, `test_credit.py` | That credit pays only after the free daily amount, never more than its limits, and nothing when it is turned off. The Python file runs the JavaScript one. |
| `owner_claude.test.mjs`, `test_owner_claude.py` | That Claude answers only the owner, and only up to the day's limit. |
| `recording.test.mjs`, `test_recording.py` | Where a finished recording is cut. The Python file runs the JavaScript one. |
| `microphone.test.mjs`, `test_microphone.py` | That a refused, missing or busy microphone is explained, also inside another app's browser. The Python file runs the JavaScript one. |
| `link.test.mjs`, `test_link.py` | The link that opens Claude with the prompt already in its box. The Python file runs the JavaScript one. |
| `chat.test.mjs`, `test_chat.py` | The written chat: its share of the day, what an answer may change, putting a change back, and what is sent and saved. |
| `tools.test.mjs`, `test_tools.py` | What the AI is told about events, messages and memory, and what of its answer gets through to the page. |
| `cards.test.mjs`, `test_cards.py` | The calendar file, the links and how a day is said. The Python file also checks that `tools.js` and `actions.py` have the same rule on what Hemi may do. |
| `memory.test.mjs`, `test_memory.py` | What Hemi remembers about the person, what it asks first and what it never keeps, and that nobody in a recording can change it. |
| `look_back.test.mjs`, `test_look_back.py` | That a search finds the right earlier session, and leaves out those no AI has read. |
| `sum.test.mjs`, `test_sum.py` | Summing up: the route with a pretend model, the prompts made from a summary, and that a saved session keeps its summary. The Python file runs the JavaScript one. |
| `action.test.mjs`, `test_action.py` | That only a link made in this browser starts Hemi without a tap. The Python file runs the JavaScript one. |
| `projects.test.mjs`, `test_projects.py` | What Hemi remembers about a project, how it is forgotten, and that Hemi is only sure of a project when the words say so. The Python file runs the JavaScript one. |
| `prompt.test.mjs`, `test_prompt.py` | The server's prompt route with a pretend model, the page's side of it, and saving one session afterwards. The Python file runs the JavaScript one. |
| `test_compare.py` | The scorer in `evals/compare/` that compares Hemi with another tool. |
| `test_private_commit_hook.py` | The guard in `.claude/hooks/` that stops private files from being committed. |

## Measurements, `evals/`

| Folder | What it measures |
| --- | --- |
| `evals/listening/` | How fast words appear (`latency.py`) and whether quiet voices survive (`quiet_speech.py`). |
| `evals/compare/` | Scores Hemi and another tool on the same recording against a short answer key, words and names apart (`score.py`). |
| `evals/speakers/` | How often Hemi names the right person. Its own [README](../evals/speakers/README.md) has the results and what did not work. |
| `evals/builds/` | Whether Hemi follows a group's ideas (`reading.py`, costs money to run) and whether a built app is truly sealed (`sandbox.py`). `conversations/` holds four invented group talks. |
| `evals/site/` | The website in a real Chrome: what a visitor can do (`page.py`), memory, calendar events and messages (`memory_and_tools.py`), how fast pages switch (`speed.py`), voice samples (`voices.py`), a recording written down after Stop, with a reload, a lost connection or the free day used up (`cloud.py`). |
| `evals/summaries/` | Invented talks of every kind (`talks.json`) and ones that go on with an earlier project (`projects.json`), what a good summary and prompt of each must hold (`checks.mjs`), and `run.mjs`, which prints what to ask a model and scores its answers. |
| `evals/triage/` | Example conversations for ranking what matters (`cases.jsonl`). |

## Other files in `companion/`

| File | What it is |
| --- | --- |
| `CHANGELOG.md` | Every version of Hemi and what changed in it, with how version numbers work. |
| `versions.tsv` | Each version and the exact state of the code it bookmarks. GitHub reads it to make the tags and release pages. |
| `pyproject.toml`, `uv.lock` | The Python program's settings and the exact versions of what it depends on. |
| `wrangler.jsonc` | Tells Cloudflare which folder is the website, which file is the server, and what the server may use. |
| `Hemi.command` | Double-click on a Mac to start Hemi's site there. |
