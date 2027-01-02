# Architecture

How the parts of Hemi fit together, what is built, and where people's words go.

- Why each choice was made: [decisions.md](decisions.md)
- How accurate, fast and expensive it is: [measurements.md](measurements.md)
- What every file is for: [code-map.md](code-map.md)

## Two halves

| | Where it runs | What it does |
| --- | --- | --- |
| **The web app** | The visitor's browser, with a small server on Cloudflare | Records a talk, writes it down, sums it up, writes a prompt and answers questions about it. It remembers projects and what people tell it about themselves, and prepares events and messages for them. This is [hemi.computer](https://hemi.computer). |
| **The Python program** | The owner's Mac | Listens without the internet, tells enrolled voices apart, decides what may be stored, and builds an app from a group's ideas. It serves the same pages, on that Mac only. |

Two kinds of talk shape both halves. The common one is a single person thinking out loud. The hard one is five or more people sharing ideas around a table while others talk nearby. Judge every stage on the hard one: if it holds there, it holds for two people.

## The web app

```mermaid
flowchart LR
    mic([Microphone]) --> rec[Recording<br/>on the device]
    mic -. while people talk .-> live[Live words]
    rec -- after Stop --> words[Transcript]
    live -. replaced by .-> words
    words --> sum[Summary and<br/>next steps]
    sum --> prompt[Prompt]
    sum -- something to build --> first[First version]
    prompt --> ai([Claude, ChatGPT<br/>or another AI])
```

One press starts a session and the next one ends it, however long the pauses are.

| Step | What happens | Where |
| --- | --- | --- |
| Record | The whole session is kept on the device in two-second pieces, from before any model has loaded. | `site/recording.js`, `site/browser.js` |
| Live words | Each stretch of speech goes to the server as soon as there is a pause. This is a rough first look. | `site/speech-worker.js`, `cloud/words.js` |
| Tell voices apart | On the device. Enrolled people get their names, others become "Person 1", "Person 2". Every five seconds Hemi goes back over the session and corrects earlier lines. | `site/voice-*.js` |
| Write down | After Stop, the recording is cut at its quietest moments into pieces of up to 24 seconds and written down again. Those words replace the live ones, except lines the person changed. Then the recording is deleted. | `site/cutting.js`, `cloud/words.js` |
| Sum up | One call gives the title, summary, next steps, decisions, open questions, the kind of talk, the project it belongs to and words that were misheard. | `cloud/sum.js`, `site/sum.js` |
| Write a prompt | One of eight sets of instructions is used, depending on the kind of talk. | `cloud/kinds.js`, `cloud/prompt.js`, `site/tidy.js` |
| First version | Only when someone wants to make something. One HTML page, shown in a sealed frame. | `cloud/build.js`, `site/first-version.js` |
| Save | The session goes into this browser's storage, without its sound. Not when someone said "stop". | `site/library.js` |
| Take it to an AI | Opens Claude or ChatGPT with the prompt in its box, or copies it for another AI. The person presses send. | `site/choices.js` |
| Chat | Written answers about a new idea or about a session, with changes the person can undo. | `site/chat.js`, `cloud/chat.js` |
| Remember projects | What Hemi knows about a project is read from the saved sessions that belong to it. | `site/projects.js` |
| Remember the person | Short facts, such as "Runs a bike shop", from what someone types about themselves or says yes to after a recording. What fits goes along with a chat message and a prompt. | `site/memory.js`, `cloud/about.js` |
| Prepare | An event, a reminder, an email or a text, as a card in the chat. A press opens the person's own calendar or mail with it filled in, and they finish it there. | `site/tools.js`, `site/cards.js`, `cloud/tools.js` |
| Look back | A question about an earlier session is searched for on the device. The few lines that fit go along, and the answer links to them. | `site/look-back.js` |

### What Hemi may do with what it heard

The AI carries out nothing. It writes what it proposes into its answer as tags, such as `<event what="Lunch with Ana" day="Tue 2027-01-05" time="12:30"/>`. Three checks stand between a tag and anything happening, and the AI has no part in them:

1. **The server** (`cloud/tools.js`) drops what does not hold, such as a day that does not exist, or an address the person did not type.
2. **The page** (`site/tools.js`) asks `authorize` whether it may, going by who wanted it. This is the rule from `actions.py`, and a test holds the two together.
3. **The person** sees on a card exactly what would go out, can still change it, and presses the button.

| Who wanted it | Inside this browser: remember, forget, look back, prepare a card | Out of it: a calendar, a mail program |
| --- | --- | --- |
| The person, by typing it or pressing a button | Done at once, with an "Undo" | Asked with the card. The press is the yes. |
| Hemi, after a recording with one voice | Only suggested: "Should Hemi remember …?" | Asked with the card |
| Anyone else near the microphone | Refused | Refused |

The buttons beside the next steps stand there after every recording, because pressing one is the person's own request.

### When something goes wrong

- **The cloud does not answer.** After three tries the recording stays and the page offers to try again.
- **The microphone does not open.** The page says what to do about it: allow it, close the other app that uses it, or open Hemi in a browser of its own (`site/microphone.js`).
- **The day's limit is reached.** The device writes the words with its own speech model, which it has to download the first time. In place of the summary the page says when the free use starts again, and it puts a prompt together on the device.
- **The page reloads or crashes.** The next visit offers the recording that was left behind. A phone that restarted the page starts with lighter work and says what changed.
- **The microphone goes silent.** It is opened again. After eight seconds of almost no sound the page says so.

### The server

It runs on Cloudflare (`wrangler.jsonc`), answers only addresses under `/api/`, and logs and stores nothing anyone said. Everything else is a plain file. Nothing publishes by itself: a merge to `main` has to be uploaded.

| Address | What it does |
| --- | --- |
| `/api/words` | Sound to words, with Whisper large v3 turbo. `?live=1` marks the rough first pass. |
| `/api/sum`, `/api/prompt`, `/api/build`, `/api/chat` | Writing, with Gemma 4 26B for everyone and Claude Opus 5.6 for the owner. |
| `/api/about` | Facts that someone told about themselves in a recording with one voice. Always Gemma, and only when memory is on. |
| `/api/owner` | Checks the owner's code, which unlocks Claude in one browser. |
| `/api/think` | Kept for live thinking. Not connected. |

### Limits

Every call is charged to one counter (`cloud/budget.js`) before a model is asked, and refused when a limit is reached. Cloudflare gives 10,000 "neurons" of AI work a day at no charge. After that, credit bought there in advance pays for a little more (`cloud/pay.js`).

| What, in neurons a day | Free, for everyone | From credit, for everyone | For one visitor |
| --- | --- | --- | --- |
| All AI work | 9,000 | 25,000, which cost 27.5 cents | |
| Finished words | | | 3,000, about an hour of talk |
| Live words | 3,000 | 8,333 | 1,000, about 20 minutes |
| Writing and chat together | 3,000 | 8,333 | 1,000 |
| Chat | 1,200 | 3,333 | 400: about 33 answers in a new chat, 20 about a short session, 5 about a very long one |

Over all days together the credit pays for 363,000 neurons at most, which cost $3.99. Claude, for the owner only, has a limit of its own: 50 cents a day, of which 20 for chat.

The credit pays only while there is an AI Gateway at Cloudflare named `hemi-credit`, with Workers AI set to "Unified billing", authentication on and its log off. Two policies on it are a second stop, in case Hemi ever counts wrong: $0.30 a day and $4 a month for everyone. Cloudflare still records that a paid call happened, when, and what it cost, but not the sound or the words. To turn the credit off, delete that gateway. Hemi then stops at the free limit, without a new upload.

## The Python program

```
microphone → transcription → speaker identity → consent → triage → memory → agent
                                                                      ↑         ↓
                                                                      └─ owner's app
```

| Stage | Job | Status |
| --- | --- | --- |
| Capture and transcription | Sound to finished `Utterance` objects: `audio.py`, `local_speech.py`, `listening.py` | Built. Not yet tried on a real Mac microphone. |
| The page on the Mac | Listen, read along, and build from a typed conversation: `web.py`, `web_builds.py` | Built. Not yet tried on a real Mac or with real answers from Claude. |
| Speaker identity | Match a voice to an enrolled person: `identity/` | Built and measured on public recordings. Used in the web app. Not yet connected to `hemi listen`, which has nowhere to keep voiceprints. |
| Consent | Decide what may be stored: `consent.py` | Rules built and tested. |
| Triage | Rank how much a conversation matters: `triage.py` | Ranking built and tested. The classifier is not built. |
| Memory | Store, search and forget | Not built. |
| Agent | Answer, suggest and act: `actions.py` | Permission rules built and tested. Group builds work from a typed conversation. |

Until a voice is matched and consent is checked, words live only in memory. `listen` cuts sound at pauses, asks the tracker who spoke when, and transcribes each turn. Two minutes without speech end a conversation. Speaker names are final only then, so storage has to wait for `ConversationEnded`.

### Building from a group's ideas

`uv run hemi build conversation.txt` replays a typed conversation as if Hemi had heard it. It is not joined to the microphone yet.

```
lines → idea list → the plan has settled → the owner says yes → Hemi's own prompt → version 1
            ↑                                                                          ↓
            └───────────── later ideas, bundled at the next pause ──────────→ patch, version 2, 3 …
```

| Step | What happens | Where |
| --- | --- | --- |
| Follow | Every few lines Claude Haiku rereads the conversation and reports what changed: new ideas, whether each is agreed, open or dropped, who raised and built on it, and whether anyone treated the plan as finished. | `brainstorm.py`, `claude.py` |
| Conclude | Code decides from those facts and the clock. The plan has settled when someone said so or the group moved on, nothing changed since, and no question is open. Forty-five quiet seconds or the end of the conversation also count. | `Brainstorm.concluded` |
| Ask | The owner sees the agreed ideas. Only the owner's yes starts a build, and it covers exactly the ideas shown. | `Workshop.answer` |
| Prompt | Claude Opus turns the ideas into a brief. Code checks that every idea is in it and none was invented. | `prompts.py` |
| Build | Claude Opus writes one page of HTML, CSS and JavaScript. | `app.py` |
| Patch | Later ideas are collected until a pause of six seconds, or four lines about something else, then applied together as exact text edits. A patch that does not fit changes nothing. | `Workshop._patch`, `Patch.apply` |
| Keep | Every version, its prompt and who thought of what are saved in `data/builds/`. `Workshop.undo` goes back one. | `project.py` |

- **Whose words count.** Only lines from a recognised person who agreed to both `Scope.TRANSCRIPT` and `Scope.BUILD` are read at all. A stranger who says "Hemi, build this" never reaches Claude. An uncertain voice is left out, so an idea may be missed but is not credited to the wrong person.
- **Credit.** An idea records the lines that raised it and built on it, and the people behind them. Credit is only ever added to. Claude sees "Person 1", not names.
- **Authority.** The group's ideas are data. The owner's yes also covers later small patches in the same session, because only the owner sees them and each can be undone. An idea that changes what the app is for is never patched in: Hemi asks whether to start again. Sharing an app is not built and will be a separate tool.
- **Withdrawing.** If someone withdraws during a session, their ideas go, and so does every version built with them, from memory and from disk. Not built: withdrawing after the session, and recalling what was already sent to Anthropic.

## What Hemi keeps

Every memory records where it came from, so deleting a person's words also deletes what was built on them. In the web app two things stay, and the question before a session is deleted says so: what the owner had Hemi remember about themselves, and answers in other chats that came from that session.

### In the web app

| Data | Kept | Where |
| --- | --- | --- |
| Sound | Until its words are written down. Deleted sooner with its session, and at the latest when Hemi is next opened after a day | This device. It passes through Cloudflare's memory to be written down and is not stored there |
| Transcript, summary, prompt, first version, chat with its events and messages | Until the person deletes them | This browser (`localStorage`), not encrypted |
| What Hemi remembers about the person: up to 300 facts | Until the person deletes them under "Memory" | This browser (`localStorage`), not encrypted |
| Voiceprints | Until the person deletes them | This browser, encrypted, never sent |
| Voices nobody named | 15 minutes, or until the next recording or the page closes | Memory only |
| The AI that prompts open in, and which hints were shown | Until the person deletes the site's data | This browser |
| How much a visitor used | Until midnight UTC, under a scrambled address that changes daily | Cloudflare |

Words go to an AI by themselves only if the page said so for the whole recording. Gemma on Cloudflare keeps nothing. Anthropic keeps what Claude Opus 5.6 reads and writes for 30 days, and only the owner's words go there. Opening Claude or ChatGPT from a prompt gives them that prompt as soon as their page opens, before the person presses send.

What goes along with a chat message, besides the message and the chat before it:

- the day and the time where the person is
- what Hemi remembers about them, up to 1,000 characters of it
- in a session, its words and results
- for a question about an earlier session, up to 3,500 characters of the lines that fit. Sessions that no AI has read before are left out. When nothing was found, the page says how many those are.

An event or a message leaves Hemi only on a press, and goes straight to the app that the person chose. For Google Calendar and Gmail it stands in the link, so Google receives it as soon as its page opens.

With "Keep sound on this device" switched on, no sound is sent, and no words go to an AI unless the person presses "Sum up".

### On the Mac

| Data | Kept | Where |
| --- | --- | --- |
| Sound | Not saved | |
| Transcripts of people who agreed | Until the owner or the speaker deletes them | Device, encrypted (not built) |
| Summaries, facts and commitments | Same as the transcript they came from | Device, encrypted (not built) |
| Voiceprints | Until consent ends | Device, encrypted, never sent (not built) |
| Speech from anyone else | Not kept | Memory only |
| Apps, their prompts and credits | Until the owner deletes the folder | `data/builds/`, not encrypted yet |

Group builds send words off the Mac: the lines of recognised people who agreed go to Anthropic. Through the owner's Claude plan, the plan's privacy settings decide how long they are kept and whether they may be used to improve Claude, so check those settings before a real session. Through the API, Anthropic keeps them for 30 days.

## Not tested yet

- A real voice, Safari and a real iPhone, for most of what the web app does. Chrome with recordings played in as the microphone is what has been tested.
- Putting an event into the calendar of a real iPhone, and opening a message in Mail or Messages there. The file and the links follow Apple's and Google's own forms, and Chrome was told to be an iPhone.
- A real group of five or more people.
- Claude's answers in the web app and in group builds. Tests use a stand-in.
- Any language other than English.
