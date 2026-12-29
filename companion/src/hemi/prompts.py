"""The prompts Hemi writes for itself, from the idea list and never from raw speech."""

from collections.abc import Mapping

from pydantic import Field

from hemi.brainstorm import BadAnswer, Changes, Idea
from hemi.models import Model

APP_RULES = """\
Rules for the app:
- Build the smallest thing that does what is listed. Add no features of your own.
- It is one page of plain HTML, CSS and JavaScript. It has no network, so use no libraries, \
web fonts, outside images or links.
- To keep data, call hemi.save(value) with one JSON value. hemi.load() returns the last saved \
value, or null the first time. localStorage does not work.
- Later versions read data saved by earlier ones, so handle fields that are missing.
- Show anything a person typed with textContent, never innerHTML.
- It must work on a phone and with a keyboard. Label every input.
- Start empty with a short hint, not with made-up entries."""


class Feature(Model):
    idea_ids: tuple[str, ...] = Field(description="The ideas this covers.")
    requirement: str = Field(description="What a person can do and what they see.")


class Brief(Model):
    """The plan for the first version."""

    name: str = Field(description="The group's name for the app, or a short plain one.")
    purpose: str = Field(description="One sentence: who it is for and what it does for them.")
    features: tuple[Feature, ...]
    assumptions: tuple[str, ...] = Field(
        description="Choices the group did not make but the app cannot work without."
    )

    def check(self, ideas: Mapping[str, Idea]) -> None:
        covered = {idea_id for feature in self.features for idea_id in feature.idea_ids}
        if missing := ideas.keys() - covered:
            raise BadAnswer(f"No feature covers these ideas: {sorted(missing)}")
        if extra := covered - ideas.keys():
            raise BadAnswer(f"These ideas are not in the list: {sorted(extra)}")
        if any(not feature.idea_ids for feature in self.features):
            raise BadAnswer("Every feature must come from at least one idea.")

    def prompt(self) -> str:
        features = "\n".join(f"- {feature.requirement}" for feature in self.features)
        assumed = "\n".join(f"- {text}" for text in self.assumptions) or "- None"
        return (
            f"Build a bare-bones version of {self.name}.\n\n{self.purpose}\n\n"
            f"What it does:\n{features}\n\nAssumed, because the group did not say:\n{assumed}\n\n"
            f"{APP_RULES}\n"
        )


def patch_prompt(changes: Changes) -> str:
    sections = (
        ("Add", changes.added),
        ("Change to", changes.changed),
        ("Remove", changes.removed),
    )
    wanted = "\n\n".join(
        f"{title}:\n" + "\n".join(f"- {idea.text}" for idea in ideas)
        for title, ideas in sections
        if ideas
    )
    return (
        "Update the app below with small edits. Leave everything else as it is, and keep "
        f"working with data people have already saved.\n\n{wanted}\n\n{APP_RULES}\n"
    )
