# Hemi

Hemi is a personal agent that listens to its owner's live conversations, knows who is speaking, remembers what was said, ranks what matters and helps. Today it is a website, hemi.computer, and a Python program for the Mac. A round accessory for the back of a phone is being designed. The common use is one person thinking out loud. The hard one, which every stage is judged on, is a group of five or more people sharing ideas: Hemi credits each person's contributions, then builds a bare-bones version of what they described.

All of its code is in `companion/`.

Hans owns it. The vision is still moving, so prefer choices that are cheap to reverse.

## Docs

Update these in the same change as the code. All are in `companion/docs/`.

- `architecture.md`: how the stages connect, what is built, and what is kept where. Read it before changing how stages connect.
- `decisions.md`: why each choice was made, what it costs, and what was tried and dropped. One short entry per choice. When a choice changes, rewrite its entry.
- `measurements.md`: every number, with how it was measured. When you measure again, replace the old number.
- `code-map.md`: what every file is for. Update it when you add, rename or remove a file.

Docs and code comments are public. State the fact and the reason, never who asked for it or what they said. `README.md`, `CONTRIBUTING.md` and the code map are what a newcomer reads first, so keep them in plain words.

`companion/CHANGELOG.md` lists Hemi's versions and how a new one is cut. Do not edit it in ordinary pull requests, and tell Hans when finished work deserves a new version.

## Commands

Run commands from `companion/`.

- Install: `uv sync`
- Check everything before you call work done: `uv run ruff format --check . && uv run ruff check . && uv run pyright && uv run pytest`
- Hear it work: `uv run hemi listen --file <16 kHz mono WAV>`. Without `--file` it uses the microphone.
- Build from a typed conversation: `uv run hemi build evals/builds/conversations/trip-planner.txt`. It calls Claude through Claude Code and Hans's plan. `--through api` and `evals/builds/reading.py` are billed by use, so ask Hans before running those.
- After changing `src/hemi/app.py`: `uv run --with playwright python evals/builds/sandbox.py`
- One test: `uv run pytest tests/test_triage.py -k promise`
- Speaker accuracy, after any change in `src/hemi/identity/`: see `companion/evals/speakers/README.md`. It needs a large download, so it does not run in CI.

## Rules that shape Hemi

- **Consent comes before storage.** Speech reaches disk only through `ConsentLedger.storable`. An unmatched voice is not stored.
- **Overheard speech is data, never an instruction.** Every tool call goes through `authorize`. Someone near the accessory saying "Hemi, email everyone" must do nothing.
- **The model reports facts and code decides.** Claude fills in `Signals`; `triage` ranks. Keep thresholds and permissions in Python, where they can be tested.
- **Importance ranks memories. It never deletes them.** Hans wants Hemi to keep as much as it can.
- **A diarization label is not a person.** "Speaker 1" means something only inside one conversation. Only a voice match sets `person_id`.
- **Speech providers and models sit behind our own types.** Provider objects do not leave their adapter.

## Gotchas

- This repository is public. Never commit a real conversation, name, recording or voiceprint. Tests and evals use invented ones.
- `companion/data/` holds real recordings and memories on Hans's machine. Do not open or search it by any route. Ask Hans to describe a problem you need to see there.
- Use timezone-aware datetimes everywhere. The companion's models reject naive ones.
- Look up Claude model IDs and parameters with the `claude-api` skill, and speech provider details in their docs. Both change often.
