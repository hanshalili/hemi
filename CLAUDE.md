# Hemi

This repository holds two separate products that share a name and a logo:

- **The companion**, in `companion/`: a personal agent in a small phone accessory, a round puck that snaps onto the back of a phone. It listens to its owner's live conversations, knows who is speaking, remembers what was said, ranks what matters and helps. Its main use is a group of five or more people sharing ideas: Hemi credits each person's contributions, then builds a bare-bones version of what they described. This is the active work.
- **The Bitcoin dashboard**, everywhere else: a live Node app. A push to `main` that touches its files publishes a new image. Leave it alone unless the task is about the dashboard.

Hans owns both. The companion's vision is still moving, so prefer choices that are cheap to reverse. `companion/docs/architecture.md` has its pipeline, what is built, and the reason for each choice. Read it before changing how stages connect, and update it in the same change. `companion/docs/code-map.md` says what every file is for; update it when you add, rename or remove a file. `companion/CHANGELOG.md` lists the companion's versions and how a new one is cut; do not edit it in ordinary pull requests, and tell Hans when finished work deserves a new version. `README.md`, `CONTRIBUTING.md` and the code map are what a newcomer reads first, so keep them in plain words.

## Commands

Run companion commands from `companion/`.

- Install: `uv sync`
- Check everything before you call work done: `uv run ruff check . && uv run pyright && uv run pytest`
- Hear it work: `uv run hemi listen --file <16 kHz mono WAV>`. Without `--file` it uses the microphone.
- Build from a typed conversation: `uv run hemi build evals/builds/conversations/trip-planner.txt`. It calls Claude through Claude Code and Hans's plan. `--through api` and `evals/builds/reading.py` are billed by use, so ask Hans before running those.
- After changing `src/hemi/app.py`: `uv run --with playwright python evals/builds/sandbox.py`
- One test: `uv run pytest tests/test_triage.py -k promise`
- Speaker accuracy, after any change in `src/hemi/identity/`: see `companion/evals/speakers/README.md`. It needs a large download, so it does not run in CI.
- Dashboard tests, from the top folder: `npm test`

## Rules that shape the companion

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
