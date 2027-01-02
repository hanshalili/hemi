# Decisions

What was chosen for Hemi, why, and what it costs. The option that was dropped is named, so nobody has to try it again. How the parts connect is in [architecture.md](architecture.md), and the numbers are in [measurements.md](measurements.md).

**Adding one.** Write an entry when a choice would surprise a newcomer or rules something out. A few sentences are enough: the choice as the heading, then the reason, then the cost. State facts, not who asked for it. When a choice changes, rewrite its entry instead of adding a second one. Git keeps the old text.

Everything here was decided between 2026-12-29 and 2027-01-02 and is open to change.

## What Hemi is

### Prove it in software before building hardware

The hard parts are hearing well, knowing who is talking and keeping people's trust. None of them needs the accessory, and in a browser or on a Mac each attempt takes minutes.

### Hemi is the one in the middle

Hemi listens, gets the words right and writes the prompt. The work itself goes to the AI a person already uses. So Hemi does not compete with Claude or ChatGPT, and needs no account with them.

Claude, Claude Code and ChatGPT open with the prompt already in their box, and the person presses send. Other AIs get it by copy and paste. Three limits:

- Opening the link gives the prompt to Anthropic or OpenAI before the person presses send, and it stays in the browser's history. "Privacy" in the app says so.
- The prompt is always copied as well, because these links are not officially described for every app and a prompt can get lost. Links over 8,000 characters are not used, since a server may refuse them.
- ChatGPT gets `?prompt=` and not `?q=`, because `?q=` was reported to send by itself when signed out. An empty box is better than words sent unread. This has not been tried in a real ChatGPT.

A direct connection would need a key for each AI, a server to hold them, and a question of its own to the people in the room.

### One press records one session

A thought comes, the person presses Hemi and talks for as long as they like. Everything until the next press is one session, however long the pauses. The speech code still ends a conversation after two minutes of silence, and the page no longer starts a new session when it does.

When Hemi heard only one voice, its prompts speak as that person. Otherwise they speak about a group.

The page calls this a session. The code still says `conversation`.

### The accessory has one button and one light

The front of the design is one button, and it is blank. A squeeze starts listening, two eyes glow through the front while the microphones have power, and the next squeeze stops it. That works without looking, and off is easy to tell from on.

An earlier design put listening under the left eye and a conversation under the right one, which people had to learn and find by touch. The accessory now only listens. Nobody has built it, and a hard object that presses on the front, such as a key, may still start it.

### The accessory is 60 mm wide and 3.5 mm thick

It was first drawn at 64 by 3 mm. In Apple's drawings for accessory makers, a flat 64 mm disc would ride up on the camera of an iPhone 16 Pro, while 60 mm with a curved back edge stays clear of it on every MagSafe iPhone that was checked. The extra half millimetre holds a thicker steel plate and a layer of foam, because a hard thumb would press onto the battery.

The cost is half a millimetre of thinness. All of this is worked out on paper: nobody has built one, and no safe pressure for a battery this thin is known.

### After Stop, everything happens by itself

Stop leads to the transcript, the summary, a prompt and, if someone wants to make something, a first version, with no other button to press. Earlier versions had a live list of ideas, a switch to keep each session, a player for the recording and a question before each start. They were taken out because they stood between the talk and the result.

### The results stand in the order people need them

The summary, the next steps, the prompt and the first version come first, and what was decided, what is open and other points after them. What is still being written already has its place, in its final size, and a part is drawn again only when something in it changed. Before, every new part drew the whole page again, so the summary blinked twice under the eyes of whoever was reading it.

The prompt shows its first lines and opens in a window of its own. As a box that scrolled inside the page, it caught the finger that wanted to scroll past it. The cost: the place of a first version takes its full height for as long as it is empty.

### Without Hemi's AI there is still a prompt

When the day's free use is gone, when the AI does not answer and when nobody was told that one would read the words, the page shows a prompt put together on the device. After a failed try it can go straight to Claude or ChatGPT, like a prompt from Hemi's AI, because an AI was going to read the words anyway. Otherwise its window opens first.

The window asks whether the others who spoke agreed. It leaves that out for the example, for a typed chat, and when every spoken line carries the same name. A line without a name may be anyone's, so then it asks.

### The first screen leads back to the last session

On a phone the list of sessions is behind the face at the top left, which is easy to miss. So whoever comes back finds the newest session under the face, and after the first result one line says where it is saved. Beside an open list neither is shown, and a first visit shows only the face and the circle.

### Hemi has no voice

Listening starts on one press, with a short sound and a red record button that shows for as long as Hemi listens. Hemi does not speak, and answers in writing. A spoken "I'm listening" was tried for a day and removed.

The cost: someone nearby who cannot see the screen is not told that they are being recorded, so telling them is left to the owner, and "Privacy" says so. Many places require everyone's yes before a conversation is recorded. A lawyer should check this before Hemi is sold.

### What is not finished is hidden or labelled

The menus for choosing a model, an effort level and a mode are built but stay off the page until a model is connected (`MODELS_CONNECTED` in `site/choices.js`). On Home every part says "Works today" or "Coming soon". When one of these is built, change its label in the same pull request. Home has no invented reviews or user numbers, and each example says that it is one.

## Listening

### Record first, write afterwards

The whole session is recorded on the device from the first moment, and written down after Stop. Before this, speech was cut at every pause and each scrap was read alone, so words were lost at the cuts and a reload lost the session. Cuts now fall in the quietest moments, so pieces do not overlap and a line never holds two voices.

The cost: sound rests on the device for a while, about 115 MB an hour, and is not encrypted beyond what the browser and the device do.

### Words come from the cloud, with a switch to keep sound on the device

Whisper large v3 turbo on Cloudflare makes less than half the mistakes of the model a browser can run, and nothing large has to be downloaded. Cloudflare lists the model as keeping no data, and Hemi's server logs and stores nothing. Deepgram Nova-3 was less accurate and cost ten times as much.

The cost: sound leaves the device, including the voices of people in the background who were never asked, and it needs the internet. So the app says where sound goes, and "Keep sound on this device" sends nothing, at the price of a download and about twice the mistakes. A recording made with that switch on is never sent later, even if the switch is turned off.

### Live words are only a first look

Words appear while people talk because a screen that stays empty looks broken. They are sent at every short pause, which makes more mistakes, and the whole recording is written down again after Stop. So speech is sent, and counted, twice. The live words have a smaller share of the day's limit, so that the finished transcript is never what runs out.

### Listen for quieter speech than the detector's default

Silero VAD's default threshold of 0.5 noticed soft openings late and missed some sentences. Hemi uses 0.25, adds 0.8 seconds from before each detection, makes quiet sound louder first, and after Stop writes down any sound clearly above the room even if the detector heard no speech. It may pick up more background talk.

### On the Mac, Parakeet writes the words

NVIDIA's Parakeet TDT 0.6B v2 runs on the Mac through sherpa-onnx, costs nothing, needs no account and sends no one's voice anywhere. It replaced a plan to use Soniox, a paid service ($0.12 an hour in December 2026), which stays the option if noisy places turn out too hard. It understands English only. Version 3 covers 25 languages and makes more mistakes in English.

### In the browser, Moonshine base writes the words

It is used when sound stays on the device or the day's cloud use is gone. Moonshine tiny was worse everywhere, and the smaller Whisper models wrote down the television. Moonshine's newer streaming models would be more accurate, but transformers.js 4.4.0 cannot run them. Phones get a lighter copy, because the full one is what most likely made an iPhone reload the page.

"Better ears" puts Parakeet v2 in the browser, which makes [clearly fewer mistakes](measurements.md#through-the-real-page). It is a 660 MB download that holds about 2.6 GB of memory, so it is offered on computers only and is off until the owner turns it on.

In Safari, and in every browser on an iPhone or iPad, the model runs on the processor. Its graphics mode ran out of memory there.

### A page that was restarted steps down

A phone closes a page that uses too much memory. Hemi keeps a note of what it was doing, so a page that comes back knows, turns off telling voices apart, then uses a smaller model, and says what changed. Words without names are better than a page that reloads.

### A silent microphone has to be noticed

Safari can silence an open microphone when a page makes sound. So Hemi opens it again when it goes quiet, the ring around the button moves with the sound, and after eight seconds of almost nothing the page says so. That tells a deaf microphone apart from bad writing.

### An iPhone's Action button opens a link

A website cannot take over the button, so the person makes a shortcut to `app?listen=code`. The code is made in that browser. A link with another code, or none, shows one large button instead of starting, because otherwise any page could send people to a link that turns the microphone on. This has not been tried on an iPhone.

An installed app could do better. An [`AudioRecordingIntent`](https://developer.apple.com/documentation/appintents/audiorecordingintent) can start recording from the button if the app shows a Live Activity for as long as it records.

### Recording with the screen locked needs the app

No web page can do it. The page asks the device to keep its screen on. An iPhone app needs Apple's `audio` background mode, and has to run the recording itself and write it to a file as it arrives.

## Who is talking

### Voices are matched on the device

A voiceprint is biometric data, so it never reaches a company or a server. The model is CAM++ from 3D-Speaker, 29 MB. It was as accurate as the larger ones compared, and about three times faster.

### Names are guesses until the conversation ends

Hemi describes the voice four times a second, finds the likeliest path through the voices it has met, and names one only when it is close to one voiceprint and clearly ahead of the next. So it often says that it is not sure, which is better than a wrong name. It looks back every five seconds and once more at the end, and nothing may be stored or credited before then.

A voice nobody enrolled becomes "Person 1" after three seconds of speech. Smaller groups of sound were mostly two people at once, or a stranger further away.

Words and turn-taking do not set a name. In published tests, correcting speakers from the words added wrong labels on real meetings.

### Remembering a voice needs that person's yes

Someone who is present and agrees reads aloud for twenty seconds, or is picked after a session from the people Hemi told apart. Nothing is stored before the tick. Until then, descriptions of unnamed voices stay in memory and are gone after fifteen minutes. Not measured: how often such a group of sound holds two people's voices.

The voiceprint is encrypted in the browser with a key the page can use but cannot read out. That protects a copied or backed-up profile. It does not stop someone who can open the site in the same browser profile.

### The tracker exists twice

A web page cannot run the Python code, so `site/voice-model.js` and `site/voice-tracker.js` are the Python code rewritten in JavaScript. Two copies can drift apart, so any change has to be made in both, and `evals/speakers/run.py --javascript` scores the browser's copy.

### No model that splits speech by voice

pyannote's segmentation model missed many changes of speaker in a group and took strangers in the background for a second speaker. Removing it changed no result.

## The AI that writes

### The server cannot run up a bill

Every call is charged to one counter before a model is asked, and refused at a limit (`cloud/budget.js`). Only Hemi's own pages are answered, but a program can fake that, so the limits are the real protection. They must stay: on a paid Cloudflare plan the same calls would be billed.

The free part stops a little under what Cloudflare gives for free. That holds about 16 sessions of five minutes a day for everyone together, too few for a first group of testers. So credit bought in advance pays for a little more: up to 27.5 cents a day and $3.99 in all, however many people or scripts ask. Credit runs out, while a paid plan bills whatever was used. For that to hold, automatic top-up has to stay off.

The credit's part of a day is divided like the free one. With the credit turned off or empty, the free day is therefore what it always was, and writing cannot use up the free words.

One visitor's finished words, live words and writing are counted apart. Under one shared limit, the words of a recording of about 45 minutes would have used all of it, and nothing would have been left for the summary.

Cloudflare sometimes calls the allowance gone before this counter does. It seems to count the last 24 hours and not the day in UTC that its documentation names. The credit then pays for the next hour, before the free allowance is tried again. Without credit, Hemi passes it on as "used up".

### Gemma writes for everyone, Claude for the owner

Gemma 4 26B costs nothing within the daily allowance. Claude Opus 5.6 is paid from credit at Cloudflare, so the site asks for a code that only the owner has. Ten wrong codes in a day lock a visitor out. The browser remembers the code, so anyone using that browser can spend up to the daily limit. Every call is charged at its highest possible price first and corrected afterwards. When Claude refuses, fails or reaches the daily limit, Gemma answers and the page says so.

Anthropic [keeps what Opus 5.6 reads and writes for 30 days](https://support.claude.com/articles/15425996-data-retention-practices-for-covered-models/), and the page says so wherever it names Anthropic. Opus 5.5 costs the same and is listed as keeping no data, so it is the one to go back to if that matters more. Opus 5.6 has an AI Gateway of its own, `hemi-opus`, because the gateway `hemi` allows only models that store nothing. Logging is off: Cloudflare records that a paid call happened and what it cost, without the words.

### The model proposes, and code checks

What a model says about a talk is never taken as it is:

- A summary line that mostly repeats an earlier one is dropped.
- A list line in a prompt with a number nobody said is dropped. What was really said stands under every prompt, so the next AI can check.
- A name on a step is shown only when that name is in the session.
- "Misheard" words may only be swapped for up to four words that look alike, never for a number or a name. What was heard is kept beside the line. A line the person fixed stays theirs.
- A change proposed in chat shows what it changed and can be undone.

The words of a session stand in the prompt as something to read, never as instructions. Hemi carries out none of the next steps by itself. A step that names a day, or a message to someone, has a button that prepares it.

### One call sums up and cleans up

The summary call also lists misheard words, names the kind of talk and says which project it belongs to. Rewriting the whole transcript would cost as much again as everything else, and could change what people said without anyone seeing it.

### Each kind of talk gets its own instructions

A talk is one of eight kinds: build, change, plan, tasks, decide, write, ask or think. The prompt is written with the instructions and the one example for that kind. Its length is counted from the words said, so one sentence becomes one to three sentences. Most of the gain came from better rules for every kind, and a smaller part from telling the kinds apart.

The instructions do not say "you are an expert". A study ([arXiv 2603.18507](https://arxiv.org/abs/2603.18507)) measured that such roles can make answers less accurate.

### Projects are read from saved sessions

There is no second store. A saved session carries the project it belongs to, and what Hemi knows is read from those sessions each time. So deleting a session also deletes what was known from it, and "What Hemi knows" can delete one fact.

Hemi does not guess the project. It believes the model only when the talk shares a word with one project and no other. Otherwise it asks "Is this about …?" and sends nothing it knows until the answer. With the summary go the names of the last eight projects and up to 300 characters about each, and with the prompt up to 1,400 characters about the one project.

### Chat answers in writing and has a small share

Chat helps to get an idea clear with one question at a time, and answers questions about a session with the lines it used. A chat of its own is saved as a session and can be turned into steps and a prompt. It goes on after that, and a change of mind in it changes the prompt and the summary too.

The session's words go along with a question and only then. A session over about half an hour sends only the lines closest to the question, which can miss an answer said in other words.

- **A question waits only for what it may be about.** That is the summary and the prompt. The first version takes longest and no answer needs it, so nothing waits for that.
- **The model says what to show or undo, and the page does it.** When Gemma did it itself, it put English steps into German for someone who only wanted to see them, and said "I have restored it" when nothing had happened.
- **Nothing is cut off unseen.** A message may have 12,000 letters. A longer text becomes a session or joins the open one. Of an older message that no longer fits, the rest is marked with "[…]".
- **A pasted conversation joins the transcript.** That takes two or more lines that start with a name. "Goal:" is not taken for one.

Chat has a limit of its own, so that a long one cannot use up the summaries and prompts that come after a recording. What the AI has to be told about events, messages and memory makes every question cost about 6 neurons more, so the free part holds about 100 answers a day for everyone together where it held 200. Credit pays for about 280 more.

### The AI names first what a message asks for

Every answer begins with one word: event, reminder, message, earlier or talk. The instructions ask for two opposite things, a helpful question when someone thinks an idea through and no word of advice when they only want a reminder, and Gemma mixed them up until it had to choose first.

Gemma gets the day of the week right more often than the date beside it. So when "Mon 2027-01-05" is a Tuesday, the code takes the nearest Monday, unless the person said the number themselves.

### The first version is one page in a closed box

People near the microphone can influence what it does, so it is not trusted. Only its own script may run, by its hash, inside a sandboxed frame that can load, send and open nothing and cannot read the site's storage.

## Remembering and acting

### Hemi prepares, and the person's own apps finish

An event, a reminder, an email or a text stands in the chat as a card. Its button opens the calendar, the mail program or Messages with everything filled in, and the person saves or sends it there. So Hemi needs no account, holds no key, and cannot send anything by mistake.

What it costs: one more press in the other app. Hemi cannot see whether the time is free, does not know whether the event was saved, and cannot change it afterwards. Connecting an account would solve that, and would need a sign-in and Google's review of Hemi.

- **Calendars.** On Apple's devices a calendar file opens the calendar. Of the browsers on an iPhone only Safari does that, so the others get Google Calendar's form, which cannot set an alert.
- **Reminders are calendar entries with an alert.** A web page cannot write into a reminders app, and cannot be relied on to ring once it is closed.
- **Email.** On a phone Gmail's link opens the inbox and no message, so there is only the mail program. Links get cut off when they are long, so a long message is copied to be pasted.

### What the person types about themselves is remembered, and the rest is asked

A fact that someone typed in a chat is kept at once, and a line under the answer says so, with an "Undo". Asking every time would teach people to press yes without reading. Hemi asks first when the words come from a recording or look pasted, because they can be someone else's. Nothing is remembered from a recording with several voices.

- **Never kept:** passwords, card numbers, ID numbers and bank accounts, whoever asks.
- **Asked about even when typed:** health, faith, politics, love, money and trouble with the law, unless the person asked Hemi to remember it. The list of such words is English only. The AI is told the same for every language.

Facts stay when the session they came from is deleted, because someone who clears out an old chat still wants Hemi to know their name. The question before deleting says so.

### Facts in a recording are looked for in a question of their own

When the summary also had to look for them, Gemma missed the misheard words every time ("land lord" for "landlord"). On its own the question costs 4 to 5 neurons. It goes out beside the prompt, so nobody waits for it, and only the first 4,000 characters are read.

The AI has to name the line that says it, and most words of the fact have to be in that line or the ones beside it. "Runs" and "owns" have to be said too: someone who works in a bakery was called its owner.

### A prompt uses a fact only when it matters there

"I am new to code" belongs in a prompt for an app and not in one for bread. Told to mention what matters, Gemma mentioned every fact or none. So it writes the prompt without them, and then answers yes or no for each fact and writes one sentence with those that got a yes. The code puts that sentence into the prompt when its words come from these facts, and the page says that it did.

### Earlier sessions are searched on the device

The AI says which words and time to look for, the page searches, and the AI answers from the few lines that fit. So it takes two calls, and no session leaves the device for the search itself. There is no index to keep and nothing to delete twice.

The search goes by words, rare ones counting for more. It can miss something that was said in other words. Sessions that were kept from the AI, because someone said "stop" or sound stays on the device, are kept from it here too.

The AI only names the time, such as "last month", and code counts the days. Asked for the days themselves, Gemma took the coming Monday for the last one. The days also count for less than the words, because people remember a day wrong and Gemma sometimes names one that nobody said: when the words fit much better on other days, those sessions come along too, each with its day.

## Privacy and safety

### A finished session is saved in the browser by itself

Before, closing the page lost a session unless someone had pressed Save. The cost: the words of everyone who was heard stay on the owner's device, also those of people Hemi cannot name, and the web page has no record of who agreed. In its place stand the start sound, the red button, and that nothing is saved when someone says "stop". `localStorage` is not encrypted and holds about 5 MB. Safari, and every browser on an iPhone, can clear it after seven days without a visit, so the list of sessions says so there.

### Words reach an AI by themselves only when the page said so throughout

One line under the button names who reads the words, before and during the recording. If someone said "stop", if sound is kept on the device, or if Claude was switched on halfway, nothing is sent until the person presses "Sum up".

### Overheard speech does one thing only

Saying "stop" or "Hemi, stop listening" as a whole line ends the listening, because that only makes Hemi hear less. Nothing else anyone says near it is an instruction. What a microphone heard leads at most to a question or a button, and only the person can press those.

### The page on the Mac trusts nobody else

`hemi web` answers at `127.0.0.1` only and uses nothing but Python's standard library. The page carries a random key, and the server checks it with the `Host` and the `Origin` on every request, so another website open in the same browser cannot start the microphone or read the words.

## Building from a group's ideas

### Wait for the plan to settle, then patch

Building while people still decide wastes work, and builds ideas the group drops a minute later. Later ideas are bundled at a pause, so that one edit covers "add a timer" and "no, make it a countdown".

### The first app is one page, written in one request

It needs no install and opens anywhere, and a page can be sealed off in a way a program on the Mac cannot. Hemi therefore cannot build anything with a server or an account. A coding agent in a real sandbox is the next step if the apps outgrow a page.

### Patches are exact text edits

A rewrite can quietly change parts nobody asked about. An edit either fits the current code exactly once or is refused.

### Two ways to reach Claude, and the one without a bill is the default

`claude_code.py` runs Claude Code with the owner's plan. It gets no tools, keeps no history and starts in an empty folder. `claude.py` uses the API, for when no Mac with Claude Code is nearby. Both ask the same questions.

Haiku 5.5 follows the conversation, which is the larger and simpler part. Opus 5.6 plans and builds. A free open model on the Mac would keep every word there, and is worth trying if its quality allows.

### Hemi runs the agent loop itself

Anthropic's Managed Agents would be less code, but they keep session history on a server until it is deleted, and here an approval depends on whose voice was heard.

### SQLite for memory, when it is built

One encrypted file on the owner's device, with full-text and vector search. Nothing to host, and easy to back up or destroy.

## The website

### Plain files, no build step

What is in `site/` is what the browser gets. The same pages run online and on the Mac, where the Python program fills in a key and does the listening. Cloudflare serves the files and runs the small server on its free plan.

### Two pages that feel like one

Home and the app share one top bar (`bar.css`, `bar.js`), and the browser's view transitions hold it still while the page under it changes. Two real pages keep links, the back button and shortcuts working with far less code than one page that swaps its contents.

Each page gets the other ready ahead of the press, and `_headers` lets a browser reuse a file for five minutes. So a change to the site can take five minutes to reach someone who already has it open.

### The app opens on one circle with three buttons

Record, Talk and Type stand out more that way than beside a typing box. The circle is one element all along: it turns into the record button and into the typing box, and the change can be interrupted. Talk is not connected and says so. Buttons carry symbols only, with names for screen readers. A version with a sentence and named buttons was tried and dropped.

The first time a device opens the app, four short steps explain the circle. Nothing is asked and nothing is recorded.

### One thing at a time on a phone

A computer shows the transcript and the results side by side. A phone shows the transcript, then that Hemi is thinking, then the results, with a switch to go back. Up to 900 pixels wide, the sidebar lies over the page, because the two columns are too narrow beside it.

### Waiting is playful, problems are plain

While Hemi gets ready or builds, a word such as "Bamboozling" stands where "Thinking" would. Errors, downloads and what a build is doing stay in plain words, and no waiting is added to show the playful ones.

The typing box has no dictation button, because a browser's own dictation sends the sound to its maker.

### "Try an example" needs no microphone and no AI

`site/example.js` holds an invented talk with its finished summary, steps and prompt. It is marked as an example, never saved, and uses none of the free allowance.

### Home leads with what works today

First the promise, then a whole example from talk to prompt, then projects, devices and privacy, and the accessory last. Everything about the accessory stands in one block under a line that says "Concept: not built or measured yet", and its numbers are goals.

Its pictures are renders of one 3D model, which `film.js` draws one after another as the page scrolls. They replaced a version drawn in CSS that could not show enough detail. They need no 3D library, are about 2 MB, and load shortly before they come into sight.

Hemi is the same in all of them: one matte black, a neutral white light, and eyes with the logo's proportions. Flat drawings beside them looked like another product, so the sizes are thin lines around the same renders. When the design changes, render them all again.

Where the light comes on, there are two pictures that differ only in the light, one off and one on, and the page fades the second over the first. The picture of the front is a button too, so a visitor can try the one thing it does. In the turn, the phone fades out in the render itself before the edge of the picture could cut it.

The list of parts, the box contents and the counts from saved sessions were taken out to make the page shorter. Commit 4766e90 is the last one with them.

### Ten design ideas

How both pages answer a press or a finger. The scripts are in `site/feel.js`, and `check_feel` in `evals/site/page.py` measures them. With reduced motion nothing moves, and every answer still shows.

| Idea | Where |
| --- | --- |
| Pulse to confirm | A copy or a save makes its button swell once and say "Copied" or show a tick. |
| Expand the same element | The circle turns into the record button and the typing box. Windows grow out of the button that opened them. |
| Crossfade symbols with blur | Copy into tick, and the microphone into the record button, so the eye sees one change. |
| Rubber-band past the edge | The phone sidebar gives less and less when pulled past its edge, then springs back. |
| Reveal with masks | A prompt or first version someone waited for is uncovered from the top. |
| Stage the focus | The page blurs behind a window, and the sidebar dims while Hemi listens. |
| Frequency of use | The AI used last comes first next time. |
| Fitts's law | On touch screens every button has at least 44 pixels to hit, often without looking bigger. |
| Hick's law | Only one of the "Open in" buttons is bright, so there is one clear next step. |
| Doherty threshold | Every button gives way within a tenth of a second. |

### Sounds are made from plain tones

`site/chime.js` makes them in the browser, so there is no file to load and nothing copied from another product. The start sound plays when listening has really begun, not at the press.

## Platform

### Python for the core

The speech and voice models have Python support, and it is quick to change. The rules are small enough to rewrite for a phone.
