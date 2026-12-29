<img src="../public/hemi.svg" alt="Hemi: a black circle with two white eyes" width="96">

# Hemi companion

A small companion that listens to your conversations, knows who is speaking, remembers what matters and helps. Its main use is a group brainstorm: it credits each person's ideas, then builds a bare-bones version of what they described.

**Status: listening.** Hemi turns live conversation into text on your Mac. It can tell enrolled voices apart in tests on public recordings ([results](evals/speakers/README.md)), but that is not connected to live listening yet. It can't remember or act yet. The rules for consent, importance and permissions are built and tested. See [the architecture](docs/architecture.md).

## Listen on a Mac

You need [uv](https://docs.astral.sh/uv/). From this folder:

```sh
uv run hemi listen
```

The first run downloads the speech model (about 480 MB). macOS then asks to let your terminal app use the microphone. Press Control-C to stop.

Hemi understands English for now. Sound and words stay on the Mac, and Hemi saves neither. The words do stay in the terminal window until you clear it, and macOS can restore that text when it reopens the window. Tell the people around you before you start.

To try a recording instead, use `uv run hemi listen --file conversation.wav` with a 16 kHz, mono, 16-bit WAV file.

## Develop

```sh
uv sync
uv run pytest
```

[CLAUDE.md](../CLAUDE.md) and `.claude/` at the top of the repository set up Claude Code for this project.
