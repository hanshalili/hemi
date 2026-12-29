import json
import re
from pathlib import Path

import pytest

from hemi.app import App, Edit, Patch
from hemi.brainstorm import BadAnswer
from hemi.project import Project
from hemi.workshop import Version

APP = App(title="Trip planner", style="p { color: red; }", body="<p>Hi</p>", script="let a = 1;")


def test_a_patch_changes_only_what_it_names() -> None:
    patched = Patch(edits=(Edit(part="script", old="a = 1", new="a = 2"),)).apply(APP)
    assert patched == APP.model_copy(update={"script": "let a = 2;"})


@pytest.mark.parametrize("old", ["not there", "", " "])
def test_a_patch_that_does_not_fit_exactly_once_changes_nothing(old: str) -> None:
    good = Edit(part="body", old="Hi", new="Hello")
    with pytest.raises(BadAnswer, match="times, not once"):
        Patch(edits=(good, Edit(part="script", old=old, new="x"))).apply(APP)
    assert APP.body == "<p>Hi</p>"


def test_a_patch_cannot_break_the_rules_a_new_app_has_to_keep() -> None:
    with pytest.raises(BadAnswer):
        Patch(edits=(Edit(part="body", old="<p>Hi</p>", new="<script>x</script>"),)).apply(APP)


@pytest.mark.parametrize(
    "change",
    [
        {"body": "<SCRIPT src=x></script>"},
        {"script": "x = '</script><script>y'"},
        {"script": "x = '<!--'"},
        {"style": "</style><p>"},
        {"body": " "},
    ],
)
def test_an_app_that_could_break_out_of_its_parts_is_refused(change: dict[str, str]) -> None:
    with pytest.raises(BadAnswer):
        APP.model_copy(update=change).check()


def test_the_page_lets_only_its_two_scripts_run_and_nothing_load() -> None:
    page = APP.page(key="k")
    [policy] = re.findall(r'Content-Security-Policy" content="([^"]+)"', page)
    assert "default-src &#x27;none&#x27;" in policy
    assert policy.count("sha256-") == 2 and "unsafe-inline&#x27;; style" not in policy
    assert 'sandbox", "allow-scripts allow-forms allow-modals"' in page


def test_the_app_is_carried_as_data_so_it_cannot_run_in_the_page_around_it() -> None:
    hostile = APP.model_copy(update={"body": "</script><script>alert(1)</script>"})
    page = hostile.page(key="k")
    assert page.count("<script") == 2
    [data] = re.findall(r'<script type="application/json" id="app">(.*?)</script>', page, re.S)
    assert "</script><script>alert(1)" in json.loads(data)["document"]


def version(number: int) -> Version:
    app = APP.model_copy(update={"script": f"let a = {number};"})
    return Version(number=number, app=app, prompt=f"prompt {number}", ideas={}, credits=())


def test_the_folder_keeps_every_version_and_the_prompt_behind_it(tmp_path: Path) -> None:
    project = Project(tmp_path / "trip")
    project.sync([version(1), version(2)])
    names = sorted(path.name for path in project.folder.iterdir())
    assert names == [
        "app.html",
        "credits.md",
        "v1-prompt.md",
        "v1.html",
        "v2-prompt.md",
        "v2.html",
    ]
    assert project.app.read_text() == (project.folder / "v2.html").read_text()
    assert (project.folder / "v1-prompt.md").read_text() == "prompt 1"


def test_a_version_that_was_undone_or_withdrawn_leaves_the_disk(tmp_path: Path) -> None:
    project = Project(tmp_path / "trip")
    project.sync([version(1), version(2)])
    project.sync([version(1)])
    assert not (project.folder / "v2.html").exists()
    assert project.app.read_text() == (project.folder / "v1.html").read_text()
    project.sync([])
    assert list(project.folder.iterdir()) == []


def test_a_project_never_takes_over_a_folder_that_already_exists(tmp_path: Path) -> None:
    with pytest.raises(FileExistsError):
        Project(tmp_path)
