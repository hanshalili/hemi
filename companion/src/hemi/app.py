"""The bare-bones app Hemi makes: one page that opens in a browser and can reach nothing else.

Anyone at the table can influence what the app does, so its code is not trusted. It runs in a
sandboxed frame that cannot load, send or open anything, and cannot read the browser's storage.
The page around it, written here, is the only way it can save anything.
`evals/builds/sandbox.py` checks this in a real browser.
"""

import base64
import hashlib
import html
import json
from typing import Literal

from pydantic import Field

from hemi.brainstorm import BadAnswer
from hemi.models import Model

BRIDGE = """\
// A content security policy cannot stop WebRTC, which can carry data out, so remove it. This
// is part of the app's one script, so it also runs in any frame the app could start.
for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) delete window[name];
{
  const tell = (message) => parent.postMessage(message, "*");
  const saved = document.getElementById("hemi-saved");
  const value = saved ? JSON.parse(saved.textContent) : null;
  window.hemi = { load: () => value, save: (next) => tell({ save: JSON.stringify(next) }) };
  addEventListener("error", (event) => tell({ problem: event.message }));
  addEventListener("securitypolicyviolation", (event) =>
    tell({ problem: "it tried to use " + (event.blockedURI || event.violatedDirective) }));
}
"""

OUTSIDE = """\
const app = JSON.parse(document.getElementById("app").textContent);
const frame = document.createElement("iframe");
frame.title = document.title;
frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals");
let saved = null;
try { saved = localStorage.getItem(app.key); } catch {}
const safe = (saved ?? "null").replaceAll("<", "\\\\u003c");
frame.srcdoc = app.document.replace("__SAVED__", () => safe);
function warn(text) {
  const problem = document.getElementById("problem");
  problem.textContent = text;
  problem.hidden = false;
}
addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow) return;
  if (typeof event.data?.save === "string") {
    try { localStorage.setItem(app.key, event.data.save); }
    catch { warn("This browser could not save your changes."); }
  } else if (typeof event.data?.problem === "string") {
    warn("Something in this version is broken: " + event.data.problem);
  }
});
document.body.append(frame);
"""

PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
html, body {{ margin: 0; height: 100%; }}
body {{ display: flex; flex-direction: column; }}
iframe {{ border: 0; flex: 1; width: 100%; }}
#problem {{ margin: 0; padding: 8px 12px; background: #111; color: #fff; font: 14px system-ui; }}
</style>
</head>
<body>
<p id="problem" role="alert" hidden></p>
<script type="application/json" id="app">{app}</script>
<script>{outside}</script>
</body>
</html>
"""


def _allow(script: str) -> str:
    digest = hashlib.sha256(script.encode()).digest()
    return f"'sha256-{base64.b64encode(digest).decode()}'"


class App(Model):
    """A one-page app in three parts, which Hemi puts together."""

    title: str
    style: str = Field(description="CSS, without a style tag.")
    body: str = Field(description="The HTML inside body, without scripts or on... attributes.")
    script: str = Field(description="JavaScript, without a script tag. Runs after the body.")

    def check(self) -> None:
        if not self.title.strip() or not self.body.strip():
            raise BadAnswer("The app needs a title and a body.")
        if "<script" in self.body.lower():
            raise BadAnswer("Put all JavaScript in script, not in body.")
        if "</script" in self.script.lower() or "<!--" in self.script:
            raise BadAnswer("The script must not contain </script or <!--.")
        if "</style" in self.style.lower():
            raise BadAnswer("Put CSS in style, without style tags.")

    def page(self, key: str) -> str:
        """The finished file. Versions that share a `key` share what people saved in the app.

        Only two scripts may run: the page's own, and the app's with the bridge in front. Each is
        allowed by its hash, so the app cannot add a script, even inside a frame of its own.
        """
        script = f"{BRIDGE}\n{self.script}"
        policy = (
            f"default-src 'none'; script-src {_allow(OUTSIDE)} {_allow(script)}; "
            "style-src 'unsafe-inline'; img-src data:; frame-src 'none'; form-action 'none'; "
            "base-uri 'none'"
        )
        document = (
            f'<!doctype html><html lang="en"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width, initial-scale=1">'
            f'<script type="application/json" id="hemi-saved">__SAVED__</script>'
            f"<style>{self.style}</style></head><body>{self.body}"
            f"<script>{script}</script></body></html>"
        )
        data = json.dumps({"key": key, "document": document}).replace("<", "\\u003c")
        return PAGE.format(
            policy=html.escape(policy), title=html.escape(self.title), app=data, outside=OUTSIDE
        )


class Edit(Model):
    part: Literal["title", "style", "body", "script"]
    old: str = Field(description="Text that appears exactly once in that part.")
    new: str = Field(description="What replaces it.")


class Patch(Model):
    edits: tuple[Edit, ...]

    def apply(self, app: App) -> App:
        """Apply every edit in order, or raise and change nothing."""
        parts: dict[str, str] = app.model_dump()
        if not self.edits:
            raise BadAnswer("The patch has no edits.")
        for edit in self.edits:
            count = parts[edit.part].count(edit.old) if edit.old else 0
            if count != 1:
                raise BadAnswer(
                    f"In {edit.part}, this text appears {count} times, not once: {edit.old!r}"
                )
            parts[edit.part] = parts[edit.part].replace(edit.old, edit.new)
        patched = App.model_validate(parts)
        patched.check()
        return patched
