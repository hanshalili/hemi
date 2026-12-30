<img src="public/hemi.svg" alt="Hemi: a black circle with two white eyes" width="96">

# Hemi

Hemi listens to a group conversation, works out who said what, and turns the talk into something useful, such as a first version of the app the group described.

**[Try it at hemi.computer](https://hemi.computer)**. There is nothing to install. Open **App**, press the microphone and allow it. Sound and words stay in your browser.

Hemi is at **version 1.4.0**. [See every version and what changed](companion/CHANGELOG.md).

## What works today

| | |
| --- | --- |
| **Listening** | Speech becomes text as people talk, in the browser or on a Mac. Nothing is uploaded. |
| **Who is talking** | An early version. A person who agrees gives a 20-second voice sample, and Hemi puts their name on what they say. When it is not sure, it says so and does not guess. |
| **Hand off** | Hemi writes a ready-made prompt from the conversation. You copy it into Claude, ChatGPT, Gemini or another AI. |
| **Build from a typed conversation** | On a Mac, Hemi follows the ideas in a typed conversation, waits until the plan settles, then builds a one-page app and patches in later ideas. |

Still to come: building straight from what Hemi hears, accounts, memory, and a small accessory for the back of a phone.

## Two projects live here

This repository holds two separate things that share a name and a logo.

| Project | Where its code is | What it is |
| --- | --- | --- |
| **Hemi, the companion** | [`companion/`](companion/) | The listening agent described above. This is the active work. |
| **The Bitcoin dashboard** | Everything else: `server.mjs`, `lib/`, `public/`, `test/`, `research/`, `training/`, `scripts/` | An older live app that forecasts how far the Bitcoin price is likely to move. See [docs/dashboard.md](docs/dashboard.md). |

They do not share code. A change to one cannot break the other, as long as files stay in their own half.

## Where to start reading

New here? Read in this order.

1. **[companion/README.md](companion/README.md)**: what Hemi does and how to run it.
2. **[companion/docs/code-map.md](companion/docs/code-map.md)**: one line on what every file is for.
3. **[companion/docs/architecture.md](companion/docs/architecture.md)**: how the parts connect, and the reason behind each choice.
4. **[CONTRIBUTING.md](CONTRIBUTING.md)**: how to make a change, with the GitHub words explained.
5. **[companion/CHANGELOG.md](companion/CHANGELOG.md)**: every version of Hemi and what changed in it.

## The folders at the top

| Folder or file | What is in it |
| --- | --- |
| `companion/` | All of Hemi the companion: its Python program, its website, its tests and its measurements. |
| `.claude/`, `CLAUDE.md` | Instructions for Claude Code, the AI tool used to build this. Worth a read: `CLAUDE.md` lists the rules the code must keep. |
| `.github/` | Automatic jobs that run on GitHub. One tests the companion, one tags its versions, and one tests and publishes the dashboard. |
| `docs/` | The dashboard's guide and picture. |
| `server.mjs`, `lib/`, `public/`, `test/` | The dashboard's server, logic, page and tests. |
| `research/`, `training/`, `scripts/` | The dashboard's model training and helper scripts. |
| `Dockerfile`, `render.yaml`, `package.json` | How the dashboard is packaged and hosted. |

## Rules Hemi keeps

Hemi hears other people, so a few rules come before any feature. The full list is in [CLAUDE.md](CLAUDE.md).

- **People agree first.** Nothing a person says is kept unless they agreed.
- **Voices stay on the device.** Sound and voice samples are never uploaded.
- **Overheard words are not orders.** If someone nearby says "Hemi, email everyone", nothing happens.
- **Not sure means not sure.** Hemi leaves a speaker unnamed before it names the wrong person.
- **Nothing real in this repository.** It is public, so tests use invented conversations and names only.

## The Bitcoin dashboard in one line

A live page that says how far Bitcoin is likely to move in the next 1, 2, 4 and 8 hours, then checks itself against what really happened. **[Open the live dashboard](https://hemi.go.altare.global/)** or read [how it works and how to host it](docs/dashboard.md).
