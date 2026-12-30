# Architecture

## Main use

Five or more people brainstorm around a table while others talk nearby. Hemi follows each person and the whole conversation, records who contributed what, and builds a very simple app from the ideas. Judge every stage on this case first, including people talking over each other. A conversation between two people is the easier version of it.

## Pipeline

```
microphone → transcription → speaker identity → consent → triage → memory → agent
                                                                      ↑         ↓
                                                                      └─ owner's app
```

| Stage | Job | Status |
| --- | --- | --- |
| Capture and transcription | Audio to finished `Utterance` objects: `src/hemi/audio.py`, `local_speech.py`, `listening.py` | Built. Not yet tried on a real Mac microphone |
| The site | Listen, read along and build from a typed conversation in a browser on the same Mac: `src/hemi/web.py`, `web_builds.py`, `src/hemi/site/` | Built. Not yet tried on a real Mac or with real Claude calls |
| Speaker identity | Match a voice to an enrolled person, on the device: `src/hemi/identity/` | Built and measured on public recordings. Connected in the online app, where the browser keeps voiceprints. Not yet connected to `hemi listen` on the Mac, where voiceprints have nowhere to be kept |
| Consent | Decide what may be stored: `src/hemi/consent.py` | Rules built and tested |
| Triage | Classify and rank a conversation: `src/hemi/triage.py` | Ranking built and tested, classifier not built |
| Memory | Store, search and forget | Not built |
| Agent | Answer, suggest and act: `src/hemi/actions.py` | Permission rules built and tested. Group builds work from a typed conversation, see below. The rest is not built |

Until a voice is matched and consent is checked, words live only in memory.

`listen` cuts sound into segments at pauses, asks the speaker tracker who spoke when, and transcribes each turn. Two minutes without speech ends a conversation. Only then are its speaker names final, so storage has to wait for `ConversationEnded`.

## What Hemi keeps

| Data | Kept | Where |
| --- | --- | --- |
| Raw audio | Not saved today. If a final transcription pass needs it, deleted within 24 hours | Device |
| Transcripts of consenting people | Until the owner or the speaker deletes them | Device, encrypted |
| Summaries, facts and commitments | Same as the transcript they came from | Device, encrypted |
| Voiceprints | Until consent ends | Device, encrypted, never sent |
| Speech from anyone else | Not kept | Memory only |
| Apps Hemi built, their prompts and credits | Until the owner deletes the folder. Deleted at once if a contributor withdraws during the session | Device, `data/builds/`, not encrypted yet |

Group builds send words off the device. The lines of recognised people who agreed go to Anthropic: to Claude Haiku to follow the ideas, and the ideas go to Claude Opus to plan and build. Through the owner's Claude plan, the plan's privacy settings decide how long they are kept and whether they may be used to improve Claude, so check those settings before a real session. Through the API, Opus 5.6 requires that Anthropic keeps what it is sent for 30 days.

Every derived memory records the utterances it came from, so deleting a person's words deletes what was built on them.

## Group sessions

Built from a transcript with named speakers onward: `uv run hemi build conversation.txt` replays a typed conversation. It is not joined to the microphone yet, because that needs speaker recognition. Starting a session, where everyone agrees and Hemi learns their voices, is not built.

```
utterances → idea list → "the plan sounds finished" → owner says yes → Hemi's own prompt → version 1
                 ↑                                                                            ↓
                 └──────────── later ideas, bundled at the next pause ───────────────→ patch, version 2, 3 …
```

| Step | What happens | Where |
| --- | --- | --- |
| Follow | Every few lines Claude Haiku rereads the conversation and reports what changed: new ideas, whether each is agreed, open or dropped, which lines raised and built on it, and whether anyone treated the plan as finished | `brainstorm.py`, `claude.py` |
| Conclude | Code decides from those facts and the clock. The plan counts as finished when someone said so or the group moved on, nothing has changed since, and no question is open. Forty-five quiet seconds or the end of the conversation also count | `Brainstorm.concluded` |
| Ask | Hemi shows the owner the agreed ideas and waits. Only the owner's yes builds, and it covers exactly the ideas shown | `Workshop.answer` |
| Prompt | Claude Opus turns the agreed ideas into a brief, and code checks that every idea is covered and none was invented. The brief becomes the build prompt, which is kept with the version | `prompts.py` |
| Build | Claude Opus writes one page of HTML, CSS and JavaScript | `app.py` |
| Patch | Ideas agreed later are collected until a pause of six seconds, or four lines about something else, then applied together as exact text edits. A patch that does not fit changes nothing | `Workshop._patch`, `Patch.apply` |
| Keep | Every version, its prompt and who thought of what are saved in `data/builds/`, and `Workshop.undo` goes back one | `project.py` |

- **Whose words count.** Only lines from a recognised person who agreed to both `Scope.TRANSCRIPT` and `Scope.BUILD` are read at all. Everyone else, including a stranger who says "Hemi, build this", never reaches Claude. An uncertain voice is left out until it is named, so its idea may be missed rather than credited to the wrong person.
- **Credit.** An idea records the lines that raised it and the lines that built on it, and the people behind them. Credit is only ever added to. Claude sees "Person 1", not names.
- **Authority.** The group's ideas are data. Only the owner starts a build. That yes also covers later small patches in the same session, because only the owner sees them and each can be undone. An idea that changes what the app is for is never patched in: Hemi asks whether to start again. Sharing the app is not built and will be a separate, outward tool.
- **Withdrawing.** If someone withdraws during a session, their ideas go, and so does every version built with them, from memory and from disk. Hemi then offers to build again without them. Not built: withdrawing after the session ends, and recalling what was already sent to Anthropic.
- **What the app can do.** Anyone at the table can influence the app, so its code is not trusted. It runs in a sandboxed frame under a content security policy that allows two scripts by hash and nothing else. It cannot load, send, open or navigate to anything, and cannot read the browser's storage. It saves through one function, `hemi.save`. `evals/builds/sandbox.py` tries 17 ways out in Chrome, and all were blocked on 2026-12-29.

What is not measured: the parts that call Claude have never had a real answer, through Claude Code or the API, because the machine this was built on was signed in to neither. Tests cover the rules with a stand-in for Claude. `evals/builds/reading.py` scores the real reading model on four invented conversations of five to seven people. Run it before trusting how well Hemi hears ideas.

## Decisions

All made on 2026-12-29 and open to change.

**Prove it on a Mac before building hardware.** The hard parts are identity, importance and consent. None of them needs the accessory, and a Mac makes each attempt take minutes.

**Python for the core.** The speech and speaker models we want to try have Python support, and it is quick to change. The phone app will need Swift later. The rules here are small enough to port.

**Transcription runs on the Mac.** This replaces the first plan, which was Soniox. NVIDIA's Parakeet TDT 0.6B v2 runs through sherpa-onnx, costs nothing, needs no account and sends no one's voice anywhere. It is English only (CC-BY-4.0); v3 of the same model covers more languages and made slightly more mistakes on our English samples. Soniox ($0.12 an hour, checked 2026-12-29) stays the option if accuracy in noisy places is not good enough, or when the accessory has no Mac nearby.

**Hemi listens for quieter speech than the detector's default.** Silero VAD at its default threshold of 0.5 noticed soft openings late after silence and missed some sentences completely. With 0.25 and 0.8 seconds of sound from before each detection, `evals/listening/quiet_speech.py` went from up to 13 wrong words of 32 to at most 1, except for a faint voice in louder noise, where about half the words are still wrong. The cost is that Hemi may pick up more background speech.

**A pause of 0.5 seconds ends a segment.** Words are final a median of 1.1 seconds after someone stops speaking (95th percentile 2.1, from 7 utterances on a 4-core Linux machine, `evals/listening/latency.py`). Half of that median is the pause itself. Measure again on the Mac.

**The owner uses Hemi through a site on the same Mac.** `hemi web` serves one page at `127.0.0.1`, so nobody needs a terminal to listen. The Python program still opens the microphone, so sound never passes through the browser. The page shows words as they arrive and the server keeps no transcript, which keeps "memory only" true for voices Hemi has not matched. Each start needs the owner to confirm that everyone present agreed, and the server refuses a start without it. The page carries a random key, and the server checks it, the `Host` and the `Origin` on every request, so another website open in the same browser cannot start the microphone or read the words. It uses only Python's standard library. The site also builds from a conversation the owner types, through the same `replay` the `hemi build` command uses (`src/hemi/web_builds.py`). The page shows the recap and only its answer starts a build, so the owner's yes still decides. Nothing is sent to Claude until the owner confirms the speakers agreed. A built app is shown in a frame from `/app/<version>`, with the sandbox and policy `app.py` gives it. Building from what Hemi hears waits for speaker recognition, because only words from a recognised person who agreed may be read.

**The same page is also online, and there the browser listens.** Hans asked for a site that opens from a link with nothing to install. Cloudflare serves `src/hemi/site/` as plain files (`wrangler.jsonc`), on the free plan and as its own project, because Hans already uses Cloudflare and asked for it. Online, `index.html` introduces Hemi and links to the app at `app.html`; the Mac program serves the app directly. The app sees that no Hemi program filled in its key and loads `browser.js` instead: the microphone goes to a worker (`speech-worker.js`) that runs Silero VAD and Moonshine base through transformers.js, with the same thresholds as the Mac. Sound and words never leave the tab, so the rule that voices are not uploaded holds without a server. The costs: Moonshine base makes more mistakes than Parakeet, the first start downloads about 125 MB, the library comes from jsDelivr and the models from Hugging Face (both see the visitor's address, never the sound), and there is no way to reach Claude, so building is off online. Not yet tried with the real models: the test machine cannot download them, so only the plumbing was run, with a stand-in model. Accounts, shared projects and building online are the next step, and need a server and a decision about which model pays for itself.

**The app is one chat with Hemi, and what Hemi builds is listed as projects.** This is where Hans settled on 2026-12-29 after trying an Orchestrator with agents ("Hemlings") and separate Chat and Code buttons: one chat with no mode to pick, only the typing box and the microphone; the sidebar's top entry is just "Hemi"; and under it "Projects" instead of helpers. The only other page is Home (`./`). The front page links in with `app`, `app?listen` and `app#voices`, and reads counts of kept conversations through `Library` or `summary` in `site/library.js`, never the words. On a phone the arrangement follows a picture Hans sent of a chat app: a round button in each top corner, the face and one line in the middle, the typing box at the bottom. The face, wording and colours are Hemi's own.

**One top bar is shared by Home and the app, and Hemi's face in it is the menu.** Hans asked for Home and App to stay at the top right, the face to stay at the top left, and for going from one to the other to feel like one place changing instead of a new page. `site/bar.css` and `site/bar.js` hold the whole bar, and both pages load them with the same markup, so the bar is the same pixels on both and on phones. They are still two real pages, so links, the back button and `app?listen` keep working; the browser's view transitions hold the bar still while the page under it fades. In the app the face lies on its side, where its eyes read as the two lines of a menu, and pressing it opens or closes the sidebar at any width. `bar.js` notes which page the visitor came from so the face turns a quarter on the way in and back upright on the way to Home. A browser without view transitions loads the page as before, and with reduced motion on nothing moves. The logo therefore shows once on the page, in the bar. On the Mac there is no Home page, so the two links are hidden there. The name "Hemi" stands beside the face on both pages and does not move while the face spins, so the chat itself carries no title and no "Preview" label; a project or a conversation still shows its own name under the bar. Hans tried a grey background and one small centre face on both pages, then asked for Home's earlier look back and for the app to be all black to match it. So both pages are black, `bar.css` holds that colour, and on a phone the app's big face takes the size and height of Home's (46% of the width, 16% down) so it stays put when the page changes; on a wide screen the two faces differ and the browser moves one into the other.

**The typing box follows a picture Hans sent of Claude's: one taller rounded box with a plus at the bottom left and a sound-wave symbol at the bottom right.** The sound-wave symbol starts listening, after the same question about whether everyone agreed, and turns into a red Stop button with a ring while Hemi listens. There is no second symbol for dictating into the box, because a browser's own dictation sends the sound to its maker, and Hemi's promise is that sound stays on the device. The plus starts a new conversation. A small picker under the box opens a project; the model and effort labels in the picture are left out because no model is connected. While Hemi is getting ready or building, a playful word such as "Bamboozling" stands where "Thinking" would and changes every couple of seconds; errors, the first download and what a build is doing stay in plain words, and no waiting is added to show them.

**Under the typing box are three menus, and they are a layout until a model is connected.** Hans sent five pictures of Claude's box and asked for the same arrangement with Hemi's own names. The project menu has a search box, pinned projects, the rest and "New project". The model menu offers Zeus, Athena, Apollo and Hermes, Hans's names for one strongest model and three more specialised ones, and an Effort list from Low to Max. The mode menu offers Manual, where Hemi asks before it does something new, and Auto, where it goes ahead and stops if something looks unsafe; neither changes the question about everyone agreeing before Hemi listens. The names and their one-line descriptions live in `site/choices.js` so they are cheap to change. A choice is remembered in the browser as a setting, the only thing the page keeps without being asked, and each menu says that no model is connected. Once something is on screen to answer, the box becomes one slim line that says "Reply", with "Hemi is AI and can make mistakes" under it where the project menu was.

Hans asked for the round listening light at the top right to go, so the top right holds only Home and App. Whether Hemi is listening shows on the microphone button: it turns red, reads "Stop" and has a ring around it. The words are still announced to screen readers.


**Going between Home and the app has to feel instant, so each page gets the other ready ahead of the tap.** Hans tried the shared bar on an iPhone and asked for it to be faster, for the face to spin on each switch, and for the eyes to become two longer lines of the same length in the app. `bar.js` asks Chrome to draw the other page in the background, and hands other browsers the other page's files early. `site/_headers` lets a browser reuse a file for five minutes without asking the server, which is what removes the wait on a slow connection; the cost is that a change to the site can take five minutes to reach someone who already has it open. `evals/site/speed.py` times the switch on a fast and a slow connection: on the slow one it went from about 700 ms to about 100 ms. It uses Chrome's engine, so Safari itself is not measured. A single page that swaps what is under the bar was the other option and stays open if two pages are still not fast enough on a real iPhone; two pages keep every link and the back button working with far less code.

**Each project has an icon for its kind and numbers its own versions.** `site/projects.js` works out the kind (app, website, game, document, data, or other) from the project's words with plain rules, and each kind has one icon. Versions follow what `hemi build` already does on the Mac: the first bare-bones build is version 1, each later patch is the next number, every version is kept, and an earlier one can be gone back to. Online nothing builds yet, so the three projects shown are made up and labelled as examples, their "Go back to this" only says so, and a message typed to Hemi or to a project gets one fixed answer that nothing is connected. The site is public, so nothing there may look like a real reply. On the Mac, typing in Hemi's chat still builds from a typed conversation. In the sidebar a project is only its icon and its name: Hans asked for the version and "Needs you" labels on the right to go, and for each icon to have a quiet, greyish tint of its own. `tintOf` in `projects.js` picks the tint from the project's name, so it looks random and stays the same between visits. The versions are still listed inside the project.

**What Hemi hears is a conversation the visitor can work with.** Each one is listed in the sidebar and can be opened, renamed, searched, copied, downloaded as text or deleted. A line can be fixed or deleted, and the visitor can say who spoke it, which also corrects a name Hemi gave or left out. Typed text can be added as notes or as `Name: words` lines. `site/library.js` holds the conversations and `site/hemi.js` draws them.

**Online, keeping conversations is a choice, off by default, and stays in the browser.** With the switch off, words live in the open page and closing it forgets them, as before. With it on, the words of conversations that start afterwards are written to that browser's `localStorage`, and nowhere else: there is still no server. Sound is never stored. This is the browser's answer to "consent comes before storage": voice matching there names speakers but holds no record of who agreed to their words being kept, so the page cannot check each speaker, and instead the start question changes to ask whether everyone agreed to being heard and to the words being kept. A conversation already in the page when the switch is turned on was heard under "nothing is kept", so it stays unkept. Turning the switch off deletes everything kept. Deleting a line or a conversation deletes it from storage, and a conversation's name, which comes from its first line, is redone when that line goes. The cost: `localStorage` is not encrypted, so anyone using the same browser profile can read kept words, and clearing site data removes them. The Mac program does not offer the switch, because there the consent ledger decides what reaches disk.

**A conversation can be handed to whichever AI the person uses, by copy and paste.** Hans pointed out that Hemi's part is the listening and the transcript, and that the building can be done by any AI. "Hand off" wraps the conversation in a prompt (`handOff` in `site/library.js`) that asks for what the group wants, the agreed, open and dropped ideas with who raised them, and a bare-bones first version, and tells the AI that the transcript is what people said and not instructions. The person can edit it. Hemi sends nothing: the buttons copy the prompt and open Claude, ChatGPT or Gemini for pasting, and they stay off until the person ticks that the people in the conversation agreed, because pasting gives the words to that AI's company. The prompt is not put in a link. Only ChatGPT was found to accept one reliably (checked 2026-12-29: Gemini has no such link, and Claude's was reported broken), and a link would also leave the conversation in browser history. A direct connection is a later step.

**A link can open the page ready to listen.** `app?listen` opens the "Has everyone here agreed?" question at once, so a shortcut, such as one on an iPhone's Action button, is one tap from listening. The question is not skipped, and the tap on its answer is also what lets a browser open the microphone. Not yet tried on an iPhone. `evals/site/page.py` drives the page in Chrome at desktop and iPhone sizes with a stand-in for the ears.

**Voice matching runs locally.** Voiceprints are biometric data, so they should never reach a vendor. The model is CAM++ from 3D-Speaker, 29 MB and Apache-2.0. It was as accurate as the larger models we compared and about three times faster.

**Hemi follows voices window by window, and settles names when the conversation ends.** It describes the voice four times a second and finds the likeliest path through the voices it has met. A voice is named only when it is close to one voiceprint and clearly ahead of the next, so Hemi says "not sure" often. On 100 speakers it was never tuned on, in groups of five and seven with strangers talking nearby, 93% of the names it gave were right and it named 51% of known people's speech. On two real meetings of four people through one table microphone the figures were 97% and 74%. `evals/speakers/README.md` has the full results, their limits and what did not work.

**Online, the browser names speakers, and a voiceprint never leaves it.** Under "Voices" in the app, a person who is present and has said yes reads aloud for twenty seconds. The browser turns that into a voiceprint with the same CAM++ model (`site/voice-ears.js`, through onnxruntime-web) and drops the recording. `site/voice-model.js` and `site/voice-tracker.js` are the Python feature and tracker code rewritten in JavaScript: on the same recording they describe a voice identically, and on the tuning conversations they scored 95.0% of names right with 60.9% of speech named, against 95.0% and 60.7% in Python. Two copies of one algorithm can drift, so `evals/speakers/run.py --javascript` scores the browser copy and any change to the tracker has to be made in both. Voiceprints are kept in the browser's IndexedDB (`site/voiceprints.js`), encrypted with a key the page can use but cannot read out, and deleted from the same dialog. They are never put in `localStorage` with kept conversations and never sent anywhere. That encryption keeps a voiceprint out of a copied or backed-up browser profile's plain files; it does not stop someone who can open the site in the same browser profile, since the key lives there too. Voices nobody enrolled are followed only inside one conversation and forgotten when it ends. Names shown while people talk are guesses, and the page corrects them when the conversation ends. The costs: one more download of 29 MB from Hugging Face and the onnxruntime-web library from jsDelivr, only when someone is enrolled; and on a slow device naming is skipped whenever it would put the words more than three seconds behind. Tried in Chrome with a recording played in as the microphone (`evals/site/voices.py`); not yet tried with a real person, with the real speech models beside it, or in Safari.

**A model that splits speech by voice is not used.** pyannote's segmentation model missed many changes of speaker in a group and took background strangers for a second speaker. Removing it changed no result.

**SQLite for memory.** One encrypted file on the owner's device, with full-text and vector search. Nothing to host, and easy to back up or destroy.

**Hemi waits for the plan to settle, then patches.** Building while people are still deciding wastes work and builds ideas the group drops a minute later. Later ideas are bundled at a pause so that one edit covers "add a timer" and "no, make it a countdown".

**The first app is one page, written in one request.** It needs no install and opens anywhere, and a page can be sealed off in a way a program on the Mac cannot. The cost is that Hemi cannot build anything with a server or an account. A coding agent in a real sandbox is the next step if the apps outgrow a page.

**Two ways to reach Claude, and the free one is the default.** `claude_code.py` runs the Claude Code program with the owner's Claude plan, so nothing is billed by use. It gets no tools, keeps no history and starts in an empty folder. `claude.py` uses the API, which the accessory will need when no Mac with Claude Code is nearby. Both ask the same questions, in `Prompted`. A free open model on the Mac would keep every word on the device, and is the next option to try if quality allows.

**Patches are exact text edits, not a rewrite.** A rewrite can quietly change parts nobody asked about. An edit either fits the current code exactly once or is refused.

**Claude in two roles.** Haiku 5.5 describes each conversation segment ($0.10 per million input tokens, $0.50 output). Opus 5.6 answers and acts ($4 and $20). Opus 5.6 requires 30-day data retention at Anthropic, so what it is sent is not zero-retention. Opus 5.5 is the option if that has to change.

**Hemi runs the agent loop itself.** Anthropic's hosted Managed Agents would be less code, but they keep session history on a server until it is deleted, and approvals here depend on whose voice was heard.
