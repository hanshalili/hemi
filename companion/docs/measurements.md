# Measurements

How well Hemi does, with what was measured, how, and what the numbers leave out. Everything was measured between 2026-12-29 and 2027-01-02. Speaker names have [a page of their own](../evals/speakers/README.md).

When you measure again, replace the old number and its date.

## What no number here covers

- A real voice in a real room. Recordings were played in, mostly read sentences.
- Safari and a real iPhone. Chrome was used for everything in the browser.
- A real group of five or more people.
- Any language other than English.
- Claude's summaries, prompts and answers, because asking it costs money.

## Words

### Each model on its own

Words wrong on 48 clips of the public [VOiCES](https://iqtlabs.github.io/voices/) recordings, each handed to the model whole. Half were recorded near the microphone and half across a room, in quiet and with a TV, music or chatter on. `evals/listening/browser_words.mjs`

| Model | Where it runs | Near | Across a room | All |
| --- | --- | --- | --- | --- |
| Parakeet v2 | Mac | 2.6% | 16.2% | 9.4% |
| Parakeet v2 ("better ears") | Browser, 660 MB | 2.9% | 19.0% | |
| Whisper large v3 turbo | Cloudflare | 4.0% | 20.0% | 12.1% |
| Deepgram Nova-3 | Cloudflare | 6.7% | 32.7% | 19.8% |
| Parakeet v3, 25 languages | Browser, 660 MB | 8.7% | 33.7% | |
| Moonshine base | Browser | 13.8% | 40.8% | 27.4% |
| Moonshine base, lighter copy for phones | Browser | | | 29.3% |
| Moonshine tiny | Browser | | 48.1% | 36.7% |
| Whisper small.en | Browser | 8.3% | 63.2% | |
| Whisper base.en | Browser | 13.0% | 65.8% | |

### Through the real page

The same clips, played into the page in Chrome as if they were the microphone: all 48 for Whisper, 24 of them for the two models on the device. The page loses words that the model alone gets, because it has to find and cut the speech first.

| What | Near | Across a room |
| --- | --- | --- |
| Whisper, whole recording written down after Stop (today) | 6.0% of 1,041 words | 23.9% of 1,048 words |
| Whisper, cut at every pause (before) | 8.0% | 28.4% |
| Moonshine base, on the device | 23% | 61% |
| Parakeet v2, on the device | 14% | 45% |

- The finished words were there 27 seconds after Stop, for about seven minutes of sound (`evals/site/cloud.py`). This was before quiet sound was made louder.
- Moonshine got 44% and 71% until two faults in the speech detector were repaired. Turning off the browser's noise filter and volume control made it worse (59% and 85%), so they stay on.
- A clip played 40 times quieter went from 13.6% of words wrong to none after quiet sound was made louder. That is 44 words, so only a sign.
- On the Mac, a lower detector threshold and 0.8 seconds of lead-in took quiet speech from up to 13 wrong words of 32 to at most 1, except for a faint voice in louder noise, where about half are still wrong (`evals/listening/quiet_speech.py`).

### How fast words appear

| Where | Time |
| --- | --- |
| Mac, after someone stops speaking | 1.1 seconds (median), 2.1 seconds (95th percentile), from 7 utterances on a 4-core Linux machine. Half a second of it is the pause that ends a segment (`evals/listening/latency.py`) |
| Cloud, one call | 1.6 to 4.5 seconds |

### How long the results take

Two invented talks with computer voices, played once each into the microphone of Chrome at hemi.computer on 2027-01-02. So they show the order of size and no more.

| | One person, 38 seconds | Three people, 29 seconds |
| --- | --- | --- |
| First words, after starting | 6.8 seconds | 7.2 seconds |
| Finished transcript, after Stop | 5.8 seconds | 7.7 seconds |
| Summary | 8.1 seconds | 10.6 seconds |
| Prompt | 9.4 seconds | 11.6 seconds |
| First version | 19 seconds | |

## Who is talking

On 100 speakers Hemi was never tuned on, in groups of five and seven with strangers nearby, 93% of the names it gave were right, and it named 51% of known people's speech. On two real meetings of four people through one table microphone it was 97% and 74%. The browser's copy of the tracker scores the same as the Python one. [Full results and limits](../evals/speakers/README.md)

## Memory and downloads in the browser

Chrome's page processes at their highest, with the real models on the processor (`evals/site/voices.py --real`).

| What is loaded | Memory |
| --- | --- |
| Moonshine base, as on a computer | 937 to 982 MB |
| Moonshine base, lighter copy for phones | 805 MB |
| Moonshine tiny | 724 MB |
| Stand-ins in place of the speech models | 486 MB |
| Parakeet v2 | about 2.6 GB |

With words from the cloud, only the 2 MB speech detector, the library that runs it and the 29 MB voice model are downloaded. With sound kept on the device it is about 160 MB, or 70 MB on a phone.

## Summaries and prompts

Gemma 4 26B on invented talks, scored by the checks in `evals/summaries/`. The talks, the checks and the instructions were written by the same hand, so these numbers show that the shape is right, not how it does on real speech.

| What | Checks passed |
| --- | --- |
| Summaries, 21 talks | 136 of 136 |
| Prompts, 21 talks, a set of instructions for each kind of talk (today) | 197 of 197 |
| Prompts, 21 talks, one good set of instructions for every kind | 194 of 197 |
| Prompts, before five of the talks were added: the first instructions, one good set, a set for each kind | 130, 141 and 145 of 146 |
| Talks that go on with an earlier project, 8 talks | 52 of 52, twice |

When earlier projects are sent along, two of the 21 ordinary talks were first taken for something else. A clearer instruction fixed it in three repeats of the four talks tried again. The full set was not run again after that.

## Memory and tools

Gemma 4 26B on invented messages and talks, on 2027-01-02, with the checks that the server makes on every answer. The messages and the instructions were written by the same hand, and the instructions were changed after earlier rounds until these came out. So the numbers show that it can work, not how often it fails.

| What | Right |
| --- | --- |
| Chat messages that ask for an event, a reminder, an email, a text, an earlier session or just an answer | 20 of 20 |
| Facts about the person in a recording, including recordings that hold none | 9 of 9 talks, and no wrong fact |
| Which of several facts a prompt should use | 13 of 13 prompts |
| The words and the time to look for when someone asks about an earlier session, in English and German | 8 of 8 questions |
| Something lasting that someone tells about themselves in a chat, or asks Hemi to remember | 5 of 5 remembered, and all 12 things out of three messages that held several |
| Something private that someone mentions in a chat and did not ask Hemi to remember | 3 of 5 left alone. The page asks before it keeps the other two. |

- In three of the chat messages the date that Gemma wrote was a day off, each time beside the right weekday, and the code put it right.
- Asked for the days of "on Monday" or "last week", Gemma wrote days that were still to come. Told to remind half an hour before a deadline, it once took the half hour off a plain "at 6" too. Code counts both now.
- When the summary had to look for facts as well, Gemma missed a misheard word every time that it had found before.

## What it costs

Cloudflare counts AI work in neurons and gives 10,000 a day for free.

| What | Neurons | Time |
| --- | --- | --- |
| One minute of sound to words | 47 | |
| A summary | 6 to 27 | 1.1 to 7.6 seconds |
| A prompt | about 9, and about 12 when Hemi knows something about the person | 2.9 seconds |
| Facts about the person in a recording | 4 to 5 | |
| A first version | about 70 | |
| A chat answer: new chat, session of 11 lines, session of 24,000 letters | 12, about 20, about 70 | 0.7 to 5.6 seconds |
| An answer from an earlier session, which takes two calls | 27 | |

The two chats about a session were measured at 10 to 17 and 63 before Hemi had tools. What they cost now is worked out from the instructions, which are 2,600 letters longer.

Sound is written down twice, so a session of five minutes with a first version costs about 560. Hemi's limit of 9,000 a day holds about 16 of those for everyone together. The 25,000 more that credit may pay for make it about 60. Paid from credit, one such session costs about 0.6 cents. The price is $0.011 per 1,000 neurons. Checked on 2027-01-02: one second of sound and one short question took 2.1 neurons, and $0.000023 from the balance.

For the owner, with Claude Opus 5.6 ($4 in and $20 out per million tokens, checked 2026-12-31), worked out from the price and not yet measured: about 4 cents for the summary of a ten-minute talk, 1 to 4 cents for a chat answer, and 15 to 25 cents for a session with a first version.

## The website

On a slow connection, going between Home and the app went from about 700 ms to about 100 ms (`evals/site/speed.py`, in Chrome).

## Safety of built apps

`evals/builds/sandbox.py` tries 17 ways for a built app to load, send, open or read something it should not, in Chrome. All were blocked on 2026-12-29.
