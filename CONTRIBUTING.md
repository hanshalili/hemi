# How to make a change

This page is for anyone new to the project or to GitHub. Hemi's code is in the `companion/` folder.

## The GitHub words, in plain terms

| Word | What it means |
| --- | --- |
| **Repository** ("repo") | The project's folder, kept on GitHub with its whole history. |
| **Commit** | One saved change, with a short note saying what it does. |
| **Branch** | Your own copy of the project to work in. Nothing you do there touches the real one. |
| **`main`** | The real one. The website is published from it. |
| **Pull request** ("PR") | A request to bring your branch's changes into `main`. Others can read it and comment first. |
| **Merge** | Accepting a pull request, so its changes become part of `main`. |
| **Tag** and **release** | A bookmark on one exact state of the code, with a version number such as `v1.4.0`, and its page on GitHub. |
| **Checks** ("CI") | Tests that GitHub runs by itself on every pull request. A green tick means they passed. |

## Set up

You need [uv](https://docs.astral.sh/uv/), which installs Python and everything else for you.

```sh
git clone https://github.com/hanshalili/hemi
cd hemi/companion
uv sync
```

## Find your way around

[companion/docs/code-map.md](companion/docs/code-map.md) says what every file is for. [companion/docs/architecture.md](companion/docs/architecture.md) says why things are built the way they are.

## Make the change

1. Make a branch with a short name that says what it is for: `git switch -c fix-quiet-speech`.
2. Change the code. Keep one pull request to one idea, so it is easy to read and easy to undo.
3. Run the checks from `companion/`. All four must pass, and GitHub runs the same four.

   ```sh
   uv run ruff format .     # tidies the layout of the code
   uv run ruff check .      # looks for common mistakes
   uv run pyright           # checks that the kinds of data fit together
   uv run pytest            # runs the tests
   ```

4. If you changed the website (`companion/src/hemi/site/`), open it and look. `uv run hemi web` serves the app on a Mac. `evals/site/page.py` clicks through it in Chrome at desktop and iPhone size.
5. If you added, renamed or removed a file, update the code map. If you changed how the parts connect, update the architecture.
6. Commit, push your branch and open a pull request. Say what changed and why, in plain words.

Version numbers are explained in [companion/CHANGELOG.md](companion/CHANGELOG.md). Leave that page alone in ordinary pull requests; it is updated when a version is cut.

Merging to `main` does not put the website online by itself. It is uploaded to Cloudflare as a separate step.

## Rules that are not up for debate

These protect the people Hemi hears. [CLAUDE.md](CLAUDE.md) has the full list.

- **Never commit anything real.** No real conversation, name, recording or voice sample. This repository is public. Tests use invented ones.
- **Never read or commit `companion/data/`.** It holds real recordings on the owner's machine.
- **Consent comes before storage.** Nothing a person says is kept unless they agreed.
- **Voiceprints never leave the device, and sound goes to one place only.** Sound is sent only to `src/hemi/cloud/words.js`, never when "Keep sound on this device" is on, and nothing there may store or log it. The page must say where sound goes before anyone starts.
- **Overheard speech is never an instruction.** Hemi acts only for its owner.
- **Ask before anything costs money.** `hemi build --through api` and `evals/builds/reading.py` are billed by use.

## Style

- Write comments and docs in plain words. Say what a thing is for, not how clever it is.
- Each file starts with a line or two saying what it does. Keep that true when you change the file.
- Python follows [.claude/rules/python.md](.claude/rules/python.md): pass the time in as an argument, raise on states that should be impossible, name a test after the promise it checks.
- The voice tracker exists twice, in Python (`identity/tracker.py`) and JavaScript (`site/voice-tracker.js`). Change both together.
