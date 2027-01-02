# Using Hemi

How to use Hemi on the web, on a Mac and in the terminal. [The front page](../README.md) says what it is.

## On the web

Open **[hemi.computer](https://hemi.computer)**, then **App**, press the microphone and allow it. Tell the people around you first: Hemi makes a short sound when it starts, and does not speak.

- **Stop** ends the recording. Saying "stop" does too. Hemi then writes the summary, the next steps and a prompt, and a first version if you talked about making something.
- **Sessions** on the left lists every recording. Open one to rename it, fix a line, say who spoke, copy it, download it or delete it. Each one is saved in that browser only. Safari can delete them after a week without a visit, so copy what you want to keep. If someone says "stop", that session is not saved unless you press **Save**.
- **Get prompt** opens the prompt so that you can change it, copy it or open it in the AI you use.
- **Voices** is where someone who agrees gives a voice sample, so that Hemi can put their name on what they say.
- **Chat**, the message bubble, answers in writing. Ask for an event in your calendar, a reminder, an email or a text, and Hemi prepares it. You add or send it in your own app. Ask what someone said in an earlier session, and Hemi looks for it.
- **Memory** shows what Hemi knows about you: what you told it in a chat, what you said yes to after a recording, and what you wrote there. Change it, erase it or switch it off.
- **Settings** has the switch **Keep sound on this device**. Hemi then downloads a speech model once (about 160 MB, or 70 MB on a phone), makes about twice as many mistakes, and sends no words to an AI unless you press **Sum up**.

It is free up to a daily limit that everyone shares. After that, until midnight UTC, Hemi writes the words on the device and gives you a prompt without a summary.

To start it from an iPhone's Action button, open Hemi in Safari on that iPhone and choose **Action button** in Settings. It gives you a link and the steps to make a shortcut of it.

## On a Mac

You need [uv](https://docs.astral.sh/uv/). Open this folder in Finder and double-click **Hemi.command**, or run `uv run hemi web`. Your browser opens the same page, and this time the Mac does the listening.

The first start downloads the speech model (about 480 MB), and macOS asks to let Terminal use the microphone. A Terminal window stays open while Hemi runs. Close it to stop Hemi.

What the Mac hears is sent nowhere, other devices cannot open the page, and closing it forgets what was said.

### Build an app from a conversation

Paste a conversation into the box at the bottom, one line per turn as `Name: what they said`, or press **Try an example**. Hemi lists the ideas it found and asks before it builds a one-page app.

From the terminal:

```sh
uv run hemi build evals/builds/conversations/trip-planner.txt
```

The app, every version of it, the prompt Hemi wrote and who thought of what are saved in a new folder under `data/builds/`. Open `app.html` in a browser.

Hemi asks Claude through [Claude Code](https://claude.com/claude-code), so that has to be installed and signed in (run `claude` once). There is no charge per use, but it counts towards your plan's limits. The words go to Anthropic, so use only conversations whose speakers agreed.

`--through api` uses Anthropic's API instead, which is billed by use. Sign in first with `ant auth login` or set `ANTHROPIC_API_KEY`.

## In the terminal

```sh
uv run hemi listen                          # the microphone
uv run hemi listen --file conversation.wav  # a 16 kHz, mono, 16-bit WAV file
```

Press Control-C to stop. Sound and words stay on the Mac and Hemi saves neither, but the words stay in the terminal window until you clear it.

## Develop

```sh
uv sync
uv run ruff format --check . && uv run ruff check . && uv run pyright && uv run pytest
```

[CONTRIBUTING.md](../CONTRIBUTING.md) walks through making a change, and [the code map](docs/code-map.md) says what every file is for.
