<img src="../public/hemi.svg" alt="Hemi: a black circle with two white eyes" width="96">

# Hemi companion

A small companion that listens to your conversations, knows who is speaking, remembers what matters and helps. Its main use is a group brainstorm: it credits each person's ideas, then builds a bare-bones version of what they described.

**Status: foundation.** The rules for consent, importance and permissions work and are tested. Hemi cannot listen yet. See [the architecture](docs/architecture.md).

## Develop

You need [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run pytest
```

[CLAUDE.md](../CLAUDE.md) and `.claude/` at the top of the repository set up Claude Code for this project.
