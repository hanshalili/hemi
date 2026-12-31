<img src="docs/hemi.svg" alt="Hemi: a black circle with two white eyes" width="96">

# Hemi companion

A small companion that listens to your conversations, knows who is speaking, remembers what matters and helps. Its main use is a group brainstorm: it credits each person's ideas, then builds a bare-bones version of what they described.

**Status: listening, and building from a typed conversation.** Hemi turns live conversation into text on your Mac, in its own site or in the terminal. Given a typed-out conversation, it works out the group's ideas, waits until the plan settles, builds a one-page app and patches in what people add afterwards. Hemi can tell enrolled voices apart ([results](evals/speakers/README.md)). Online, the app names speakers as they talk, as an early version; on the Mac that is not connected to listening yet.

New to the code? [The code map](docs/code-map.md) says what every file is for, [the architecture](docs/architecture.md) says why it is built this way, and [CONTRIBUTING.md](../CONTRIBUTING.md) says how to make a change.

## Hemi online

Hemi is online at **https://hemi.computer**. The same page is hosted on Cloudflare as plain files (`wrangler.jsonc`), as a project of its own. Open the link, open **App**, press **Listen** and allow the microphone. There is nothing to install.

Online, the browser records the whole session on the device. While you talk, the sound goes to Cloudflare, where the Whisper speech model turns it into words and nothing is kept. When you press Stop, Hemi goes over the whole recording once more to get the words right, and the recording is deleted. There is no speech model to download. Then an AI reads the words by itself and writes a summary, the next steps and a prompt you can use. If you talked about something to build, it also makes a simple first version you can try on the page. For most people that AI is Gemma on Cloudflare, which keeps nothing; for Hemi's owner it is Claude. If someone says "stop", no AI reads the words unless you press **Sum up**. It is free up to a daily limit shared by everyone; after that Hemi downloads its own speech model and writes the words on the device until the next day.

To send no sound at all, switch on "Keep sound on this device" in the app's sidebar. Hemi then downloads a speech model once (about 160 MB, or 70 MB on a phone), makes about twice as many mistakes, and sends no words to an AI unless you press **Sum up** (see `docs/architecture.md`).

Each conversation Hemi hears is listed on the left. Open one to rename it, fix a line, say who spoke, copy it or download it. Closing the page forgets them. Press **Save** on one to keep it in that browser only, if the people who spoke are fine with that.

**Hand off** turns a conversation into a ready-made prompt for the AI you use. Hemi sends nothing: you copy the prompt and paste it into Claude, ChatGPT, Gemini or another AI, once the people in the conversation have agreed to that.

Hemi's face at the top left opens and closes the sidebar, and **Home** and **App** stay at the top right. **Hemi** at the top of the sidebar is the chat, and **Projects** under it show how what Hemi builds will be listed: an icon for the kind of project, and a version number that goes up by itself with each change. They are examples for now, and nothing is connected to them yet.

To start from an iPhone's Action button: in the Shortcuts app make a shortcut with **Open URLs** set to `https://hemi.computer/app?listen`, then choose it under Settings, Action Button, Shortcut. Pressing the button opens Hemi ready to listen; one more press starts it. Hemi makes its sound and says out loud that it is listening, and anyone can say stop.

## Open Hemi's site on your Mac

You need [uv](https://docs.astral.sh/uv/). In Finder, open this folder and double-click **Hemi.command**. Your browser opens Hemi's site. Tell the people in the room, press **Listen**, and the words appear as people speak. Press **Stop** when you are done.

The first start downloads the speech model (about 480 MB), and macOS asks to let Terminal use the microphone. A Terminal window stays open while Hemi runs. Close it to stop Hemi.

From a terminal, `uv run hemi web` does the same.

To build an app, type or paste a conversation into the box at the bottom, one line per turn as `Name: what they said`, and press the arrow. **Try an example** fills in an invented one. Hemi shows the ideas it found and asks before it builds. The app then appears in the page, and each version is kept in a new folder under `data/builds/`. This needs Claude Code, as described under "Build an app from a conversation" below, and the typed words go to Anthropic.

The site works only on this Mac: it answers at `127.0.0.1` and other devices cannot open it. Hemi saves nothing it hears. Those words are in the open page only, so closing or reloading the page forgets them. Tell the people around you before you start.

## Listen in the terminal

You need [uv](https://docs.astral.sh/uv/). From this folder:

```sh
uv run hemi listen
```

The first run downloads the speech model (about 480 MB). macOS then asks to let your terminal app use the microphone. Press Control-C to stop.

Hemi understands English for now. Sound and words stay on the Mac, and Hemi saves neither. The words do stay in the terminal window until you clear it, and macOS can restore that text when it reopens the window. Tell the people around you before you start.

To try a recording instead, use `uv run hemi listen --file conversation.wav` with a 16 kHz, mono, 16-bit WAV file.

## Build an app from a conversation

Type a conversation into a text file, one line per turn as `Name: what they said`, with a blank line wherever people paused. There are four invented ones in `evals/builds/conversations/`.

```sh
uv run hemi build evals/builds/conversations/trip-planner.txt
```

When the plan sounds finished, Hemi lists the ideas and asks before it builds. The app, each version, the prompt Hemi wrote and who thought of what land in a new folder under `data/builds/`. Open `app.html` in a browser.

Hemi reaches Claude through [Claude Code](https://claude.com/claude-code), so you need it installed and signed in with your Claude plan (run `claude` once). There is no charge per use, but it counts against your plan's limits, and your plan's privacy settings apply. The words in the file go to Anthropic either way, so use only conversations whose speakers agreed.

To use Anthropic's API instead, which is billed by use at well under a dollar for one conversation:

```sh
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
uv run hemi build --through api evals/builds/conversations/trip-planner.txt
```

## Develop

```sh
uv sync
uv run ruff format --check . && uv run ruff check . && uv run pyright && uv run pytest
```

[CONTRIBUTING.md](../CONTRIBUTING.md) walks through making a change, and [the code map](docs/code-map.md) shows where things are.

[CLAUDE.md](../CLAUDE.md) and `.claude/` at the top of the repository set up Claude Code for this project.
