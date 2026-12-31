"""Records a talk in a real Chrome and checks what Hemi writes down after Stop.

    uv run --with playwright python evals/site/cloud.py RECORDING.wav [...] [options]

Chrome plays the 16 kHz mono recordings into the page as if they were the microphone. The real
page records them, and the real worker cuts the recording and writes it down. A `.txt` file
beside a recording holds what is really said in it; then the words wrong are counted, for the
live lines and for the finished ones.

    --device    write the words down on this device instead of in the cloud
    --phone     pretend to be a phone
    --no-models no model can be downloaded at all; the cloud must do without
    --reload    reload the page halfway, then write down the recording that was left behind
    --offline   the cloud does not answer the first time; the second try must work
    --used-up   the server says the day's free allowance is gone, so the device must take over
    --owner     hold an owner's code: every request must carry it, and Grok misses one piece
    --quiet     play everything 40 times quieter, with the browser's own volume control off
    --silenced  the microphone goes silent halfway, as Safari's can; the page must reopen it
    --chrome=   the path of the Chrome to use

This script stands in for Hemi's server on Cloudflare: it answers with how long each piece was,
or, when HEMI_WORDS names an address that takes the same sound, with the real words from there
(HEMI_WORDS=https://hemi.computer/api/words spends the day's free allowance). HEMI_SITE names
another copy of the site folder, to compare an older version. It needs the internet for the
speech models, unless HEMI_DETECTOR names a folder holding the detector's `onnx/model.onnx`.
"""

import array
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

from playwright.sync_api import Page, Route, expect, sync_playwright

SITE = Path(__file__).parents[2] / "src" / "hemi" / "site"
SITE = Path(os.environ.get("HEMI_SITE", SITE))
OPTIONS = {a for a in sys.argv[1:] if a.startswith("--")}
DEVICE = "--device" in OPTIONS
PHONE = "--phone" in OPTIONS
RELOAD = "--reload" in OPTIONS
OFFLINE = "--offline" in OPTIONS
USED_UP = "--used-up" in OPTIONS
OWNER = "--owner" in OPTIONS
CODE = "seven-green-otters-42"
QUIET = "--quiet" in OPTIONS
SILENCED = "--silenced" in OPTIONS
NO_MODELS = "--no-models" in OPTIONS
CHROME = next((a.split("=", 1)[1] for a in OPTIONS if a.startswith("--chrome=")), None)
WORDS = os.environ.get("HEMI_WORDS")
OLDER = "HEMI_SITE" in os.environ
LEAD_IN_SECONDS = 15
RATE = 16000
IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
)
# Keeps the microphone where this script can reach it, and can switch its volume control off.
MICROPHONE = """(() => {
  const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.opened = [];
  navigator.mediaDevices.getUserMedia = async (asked) => {
    if (QUIET) Object.assign(asked.audio, { autoGainControl: false, noiseSuppression: false });
    const stream = await open(asked);
    window.opened.push(stream.getAudioTracks()[0]);
    return stream;
  };
})()"""
SILENCE = """() => {
  const track = window.opened.at(-1);
  track.enabled = false;
  Object.defineProperty(track, "muted", { value: true });
  track.dispatchEvent(new Event("mute"));
}"""
STORED = """async () => {
  const names = (await indexedDB.databases()).map(({ name }) => name);
  if (!names.includes("hemi-recordings")) return 0;
  const db = await new Promise((resolve) => {
    const request = indexedDB.open("hemi-recordings", 1);
    request.onsuccess = () => resolve(request.result);
  });
  return new Promise((resolve) => {
    const request = db.transaction("pieces").objectStore("pieces").count();
    request.onsuccess = () => { resolve(request.result); db.close(); };
  });
}"""
posted: list[float] = []
refusing = [OFFLINE]


class Server(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass

    def do_POST(self) -> None:
        sound = self.rfile.read(int(self.headers["content-length"]))
        if self.path != "/api/words":
            return self.answer(404, {"problem": "not-found"})
        assert self.headers["x-hemi-owner"] == (CODE if OWNER else None)
        if refusing[0]:
            return self.answer(502, {"problem": "failed"})
        posted.append(len(sound) / 2 / RATE)
        if USED_UP:
            return self.answer(429, {"problem": "used-up"})
        if not WORDS:
            missed = len([one for one in posted if one > 4]) == 1
            by = "grok" if OWNER and not missed else "whisper"
            return self.answer(200, {"text": f"{len(sound) / 2 / RATE:.1f} seconds", "by": by})
        told = subprocess.run(
            [
                *["curl", "-s", "-m", "60", "-X", "POST", "--data-binary", "@-", WORDS],
                *["-H", "content-type: application/octet-stream"],
                *["-H", "origin: https://hemi.computer"],
                *["-w", "\n%{http_code}"],
            ],
            input=sound,
            capture_output=True,
            check=False,
        ).stdout.decode()
        body, _, status = told.rpartition("\n")
        self.answer(int(status) or 502, json.loads(body or "{}"))

    def answer(self, status: int, body: dict[str, str]) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def microphone(recordings: list[Path], into: Path) -> float:
    """Joins the recordings with pauses, after a silence long enough for the page to get ready."""
    sound = bytes(LEAD_IN_SECONDS * RATE * 2)
    for recording in recordings:
        with wave.open(str(recording)) as file:
            assert (file.getframerate(), file.getnchannels(), file.getsampwidth()) == (RATE, 1, 2)
            samples = array.array("h", file.readframes(file.getnframes()))
            if QUIET:
                samples = array.array("h", (round(one / 40) for one in samples))
            sound += samples.tobytes() + bytes(2 * RATE * 2)
    with wave.open(str(into), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(sound)
    return len(sound) / 2 / RATE


def words_of(text: str) -> list[str]:
    return re.sub(r"[^a-z' ]", " ", text.lower()).split()


def wrong(said: str, wrote: str) -> str:
    """The share of words wrong: missed, added or changed, against the words really said."""
    told, heard = words_of(said), words_of(wrote)
    row = list(range(len(heard) + 1))
    for i, one in enumerate(told, 1):
        before, row[0] = row[0], i
        for j, other in enumerate(heard, 1):
            before, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, before + (one != other))
    return f"{100 * row[-1] / max(1, len(told)):.1f}% of {len(told)} words wrong"


def lines(page: Page) -> list[str]:
    return page.locator(".turn-text").all_inner_texts()


def wait_until_idle(page: Page) -> None:
    page.wait_for_function(
        "document.querySelector('#app').dataset.state === 'idle'", timeout=1_800_000
    )


def main() -> None:
    recordings = [Path(a) for a in sys.argv[1:] if not a.startswith("--")]
    texts = [r.with_suffix(".txt") for r in recordings]
    said = " ".join(t.read_text() for t in texts) if all(t.exists() for t in texts) else None
    directory = str(SITE)
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), lambda *a: Server(*a, directory=directory)
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    proxy = os.environ.get("HTTPS_PROXY")
    with tempfile.TemporaryDirectory() as name, sync_playwright() as play:
        seconds = microphone(recordings, Path(name) / "talk.wav")
        context = play.chromium.launch_persistent_context(
            str(Path(name) / "profile"),
            executable_path=CHROME,
            proxy={"server": proxy, "bypass": "127.0.0.1"} if proxy else None,
            ignore_https_errors=bool(proxy),
            viewport={"width": 402, "height": 760} if PHONE else {"width": 1280, "height": 800},
            user_agent=IPHONE if PHONE else None,
            args=[
                "--use-fake-ui-for-media-stream",
                "--use-fake-device-for-media-stream",
                f"--use-file-for-fake-audio-capture={Path(name) / 'talk.wav'}%noloop",
            ],
        )
        fetched: list[str] = []
        context.on("request", lambda request: fetched.append(request.url))
        # Telling voices apart is the same with or without the cloud, so leave it out here.
        context.add_init_script(
            "localStorage.getItem('hemi-ears')"
            " || localStorage.setItem('hemi-ears', '{\"voices\":false}')"
        )
        if OWNER:
            context.add_init_script(f"localStorage.setItem('hemi.owner', '{CODE}')")
        context.add_init_script(MICROPHONE.replace("QUIET", json.dumps(QUIET)))
        if NO_MODELS:
            context.route("https://huggingface.co/**", lambda route: route.abort())
        if os.environ.get("HEMI_DETECTOR"):
            # A copy of the speech detector's files, for when Hugging Face answers "too many".
            kept = Path(os.environ["HEMI_DETECTOR"])

            def detector(route: Route) -> None:
                file = kept / route.request.url.split("/main/")[1]
                if file.exists():
                    route.fulfill(path=str(file))
                else:
                    route.fulfill(status=404, body="Entry not found")

            context.route(
                "https://huggingface.co/onnx-community/silero-vad/resolve/main/**", detector
            )
        page = context.pages[0]
        page.on("console", lambda message: print("  page:", message.text))
        page.goto(f"http://127.0.0.1:{server.server_port}/app.html")

        wait_until_idle(page)
        if OLDER and not DEVICE:
            page.click("#cloud")
            page.click("#confirm-yes")
        if DEVICE and not OLDER:
            page.click("#open-side")
            page.click("#on-device")
            page.click("#confirm-yes")
            expect(page.locator("#on-device")).to_have_attribute("aria-checked", "true")
            page.click("#open-side")

        began = time.monotonic()
        page.locator("#listen-big:visible, #mic:visible, #record:visible").first.click()
        if OLDER and not DEVICE:
            page.click("#agree-yes")
        else:
            if not DEVICE:
                expect(page.locator("#first-listen")).to_contain_text("Cloudflare")
            page.click("#first-yes")
        if SILENCED:
            page.wait_for_timeout(LEAD_IN_SECONDS * 1000 + 4000)
            page.evaluate(SILENCE)
            page.wait_for_function("window.opened.length === 2")
        if RELOAD:
            page.wait_for_timeout((seconds + 1) * 1000)
            assert page.evaluate(STORED), "nothing was recorded on the device"
            page.reload()
            expect(page.locator("#left")).to_be_visible()
            page.click("#left-write")
        else:
            page.wait_for_timeout(max(0.0, began + seconds + 5 - time.monotonic()) * 1000)
            live = lines(page)
            print(f"Live lines: {len(live)}")
            if said:
                print("Live:", wrong(said, " ".join(live)))
            if not OLDER:
                assert not [one for one in posted if one > 4], "sound was sent before Stop"
            page.locator("#hearing-stop:visible, #record:visible").click()
        stopped = time.monotonic()
        if OFFLINE:
            expect(page.locator("#left")).to_contain_text("could not reach", timeout=120_000)
            assert page.evaluate(STORED), "the recording was lost with the connection"
            refusing[0] = False
            page.click("#left-write")
        page.wait_for_timeout(200)
        wait_until_idle(page)
        took = time.monotonic() - stopped
        final = lines(page)
        for line in final:
            print("  ", line)
        print(f"Written down {took:.1f} s after Stop, in {len(final)} lines")
        if said:
            print("Finished:", wrong(said, " ".join(final)))
        print(f"Sent to the cloud: {len(posted)} pieces, {sum(posted):.0f} of {seconds:.0f} s")
        assert final, "nothing was written down"
        if not OLDER:
            page.wait_for_timeout(1500)
            expect(page.locator("#playback")).to_be_visible()
            played = page.evaluate("document.querySelector('#playback-sound').duration")
            assert played > 0.8 * seconds, f"only {played} seconds can be played back"
            assert page.evaluate(STORED) == 0, "the recording was not deleted"
            assert max(posted, default=0) <= 25, "a piece is longer than the server takes"
        model = [url for url in fetched if "moonshine" in url]
        if DEVICE:
            assert not posted, "sound was sent although the cloud is off"
        elif USED_UP:
            assert model, "the page did not fall back to the speech model on the device"
            expect(page.locator("#on-device")).to_have_attribute("aria-checked", "true")
        elif not OLDER:
            assert not model, "the speech model was downloaded although the cloud answered"
        if OWNER:
            expect(page.locator("#cloud-line")).to_contain_text("xAI")
            expect(page.locator("#alert")).to_contain_text("Whisper wrote the rest")
        print("All checks passed")
        context.close()


if __name__ == "__main__":
    main()
