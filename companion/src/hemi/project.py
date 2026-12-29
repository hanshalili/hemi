"""Keep what a session made in a folder on the owner's computer."""

from pathlib import Path

from hemi.workshop import Credit, Version


def _credit(credit: Credit) -> str:
    line = f"- {credit.idea.text} Idea: {', '.join(credit.raised_by)}."
    if credit.built_on_by:
        line += f" Built on by: {', '.join(credit.built_on_by)}."
    return line


class Project:
    """`app.html` is the current version. Each version and the prompt behind it sit beside it."""

    def __init__(self, folder: Path) -> None:
        folder.mkdir(parents=True)
        self.folder = folder
        self.app = folder / "app.html"

    def sync(self, versions: list[Version]) -> None:
        """Make the folder match. A version that was undone or withdrawn is deleted."""
        key = f"hemi-{self.folder.name}"
        wanted: dict[Path, str] = {}
        for version in versions:
            wanted[self.folder / f"v{version.number}.html"] = version.app.page(key)
            wanted[self.folder / f"v{version.number}-prompt.md"] = version.prompt
        if versions:
            current = versions[-1]
            ideas = "\n".join(_credit(credit) for credit in current.credits)
            wanted[self.app] = current.app.page(key)
            wanted[self.folder / "credits.md"] = (
                f"# Who thought of what in {current.app.title}\n\n"
                f"Version {current.number}\n\n{ideas}\n"
            )
        for path in self.folder.iterdir():
            if path not in wanted:
                path.unlink()
        for path, text in wanted.items():
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                path.write_text(text, encoding="utf-8")
