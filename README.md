<img src="companion/docs/hemi.svg" alt="Hemi: a black circle with two white eyes" width="96">

# Hemi

Hemi listens to a group conversation, works out who said what, and turns the talk into something useful, such as a first version of the app the group described.

**[Try it at hemi.computer](https://hemi.computer)**. There is nothing to install. Open **App**, press the microphone and allow it. Sound and words stay in your browser.

Hemi is at **version 1.4.0**. [See every version and what changed](companion/CHANGELOG.md).

## What works today

| | |
| --- | --- |
| **Listening** | Speech becomes text as people talk, in the browser or on a Mac. Nothing is uploaded unless you switch on words from the cloud. |
| **Who is talking** | An early version. A person who agrees gives a 20-second voice sample, and Hemi puts their name on what they say. When it is not sure, it says so and does not guess. |
| **Hand off** | Hemi writes a ready-made prompt from the conversation. You copy it into Claude, ChatGPT, Gemini or another AI. |
| **Build from a typed conversation** | On a Mac, Hemi follows the ideas in a typed conversation, waits until the plan settles, then builds a one-page app and patches in later ideas. |

Still to come: building straight from what Hemi hears, accounts, memory, and a small accessory for the back of a phone.

Being tried now: [an iPhone app](companion/ios/README.md) that listens with bigger models than a browser can hold. It builds in Xcode, but has not been run on an iPhone or measured on a real group yet.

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
| `companion/` | All of Hemi: its Python program, its website, its tests and its measurements. |
| `.claude/`, `CLAUDE.md` | Instructions for Claude Code, the AI tool used to build this. Worth a read: `CLAUDE.md` lists the rules the code must keep. |
| `.github/` | Automatic jobs that run on GitHub. One tests Hemi on every change, the other tags its versions. |

## Rules Hemi keeps

Hemi hears other people, so a few rules come before any feature. The full list is in [CLAUDE.md](CLAUDE.md).

- **People agree first.** Nothing a person says is kept unless they agreed.
- **Voices stay on the device unless the group agrees otherwise.** Voice samples are never uploaded. Sound is uploaded only when the owner switches on words from the cloud and the group agreed, and it is not kept there.
- **Overheard words are not orders.** If someone nearby says "Hemi, email everyone", nothing happens.
- **Not sure means not sure.** Hemi leaves a speaker unnamed before it names the wrong person.
- **Nothing real in this repository.** It is public, so tests use invented conversations and names only.
