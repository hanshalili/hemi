<img src="companion/docs/hemi.svg" alt="Hemi's logo: a black circle with two white eyes" width="72">

# Hemi

Hemi listens while you talk, alone or with others, and turns it into a summary, your next steps and a prompt you can give to Claude or ChatGPT.

**[Try it at hemi.computer](https://hemi.computer)**. It runs in the browser, with nothing to install.

![Hemi after a recording: the transcript on the left, and the summary, next steps, decisions and prompt on the right](companion/docs/images/app.png)

## How it works

1. **Talk.** Press the microphone. The words appear while you speak.
2. **Stop.** Hemi goes over the whole recording again to get the words right, then deletes the sound.
3. **Use it.** You get a summary, the next steps and a prompt. If you talked about making something, Hemi also builds a simple first version that you can try on the page.

## What works today

| Part | State |
| --- | --- |
| Recording in the browser | Works, on a computer or a phone. |
| Summary, next steps and prompts | Works. The prompt fits the kind of talk it was, and a button opens it in Claude or ChatGPT. |
| Chat | Works. Ask about a session, change its summary, or think an idea through in writing. |
| Projects | Works. Hemi remembers on your device what earlier sessions said about a project. |
| Memory | Works. Hemi remembers on your device what you tell it about yourself. You can see, change and erase all of it. |
| Calendar and messages | Works, not yet tried on a real iPhone. Hemi prepares an event, a reminder, an email or a text, and you add or send it in your own app. |
| Earlier sessions | Works. Ask in a chat what was said weeks ago, and the answer links to the line. |
| Who said what | Early. Someone who agrees gives a 20-second voice sample, and Hemi puts their name on what they say. |
| Program for the Mac | Early. It writes down what it hears without sending sound anywhere, and builds an app from a group's typed conversation. |
| iPhone app | In the works. |
| Accessory for the back of a phone | A design. Nothing has been built or measured. |

English only for now. The [measurements](companion/docs/measurements.md) say how accurate it is, and what has not been tested yet.

## Privacy

Hemi hears other people, so these rules come before any feature.

- **Sound** goes to Cloudflare to be written down, and is not kept there. A switch keeps all of it on your device instead.
- **Words** are read by an AI model on Cloudflare that keeps nothing. Your sessions, and what Hemi remembers about you, are saved only in your browser until you delete them. There is no account.
- **Voice samples** never leave your device.
- **Overheard words are not orders.** If someone nearby says "Hemi, email everyone", nothing happens.
- **Not sure means not sure.** Hemi leaves a speaker unnamed before it names the wrong person.

[What Hemi keeps, and where](companion/docs/architecture.md#what-hemi-keeps) has the details.

## Run it yourself

You need [uv](https://docs.astral.sh/uv/), which installs Python and everything else.

```sh
git clone https://github.com/hanshalili/hemi
cd hemi/companion
uv run hemi web       # Hemi's page on your Mac
uv run hemi listen    # or listen in the terminal
```

[companion/README.md](companion/README.md) explains both, and how to build an app from a conversation.

## Find your way around

| Page | What it answers |
| --- | --- |
| [Code map](companion/docs/code-map.md) | What every file is for. |
| [Architecture](companion/docs/architecture.md) | How the parts connect, and where people's words go. |
| [Decisions](companion/docs/decisions.md) | Why it is built this way, and what was tried and dropped. |
| [Measurements](companion/docs/measurements.md) | How accurate, fast and expensive it is. |
| [Contributing](CONTRIBUTING.md) | How to make a change. |
| [Versions](companion/CHANGELOG.md) | What changed in each one. |

The website is plain HTML, CSS and JavaScript, with a small Cloudflare Worker as its server. The Mac program is Python. `CLAUDE.md` and `.claude/` hold the rules and instructions for [Claude Code](https://claude.com/claude-code), which helps build Hemi.

## Credits

Hemi stands on open models: [Whisper](https://huggingface.co/openai/whisper-large-v3-turbo) (MIT), [Moonshine](https://huggingface.co/onnx-community/moonshine-base-ONNX) (MIT), [Silero VAD](https://huggingface.co/onnx-community/silero-vad) (MIT), NVIDIA's [Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) (CC BY 4.0), CAM++ from [3D-Speaker](https://github.com/modelscope/3D-Speaker) (Apache 2.0) and Google's [Gemma](https://huggingface.co/google/gemma-4-26B-A4B-it) (Apache 2.0).

Hemi itself has no open source licence yet. You are welcome to read the code. Please ask before you reuse it.
