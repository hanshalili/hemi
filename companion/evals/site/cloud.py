"""Tries "Better words from the cloud" in a real Chrome, with a recording as the microphone.

    uv run --with playwright python evals/site/cloud.py RECORDING.wav [...] [--used-up]

Chrome plays the 16 kHz mono recordings into the page as if they were the microphone. The page
is switched to the cloud through its own switch, so the real worker cuts the speech and posts it
to /api/words. This script stands in for Hemi's server on Cloudflare: it answers with how long
each stretch was, or, when HEMI_WORDS names an address that takes the same sound (and
HEMI_WORDS_KEY its `x-test-key`), with the real words from there. With --used-up it answers as
the server does when the day's free allowance is gone, and the page must fall back to the
speech model on the device and say so.

It checks that the speech model is not downloaded while the cloud answers, and that no sound
is posted before the switch is on. It needs the internet for the speech detector, unless
HEMI_DETECTOR names a folder holding its `onnx/model.onnx`.
"""

import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

from playwright.sync_api import Route, expect, sync_playwright

SITE = Path(__file__).parents[2] / "src" / "hemi" / "site"
USED_UP = "--used-up" in sys.argv
WORDS = os.environ.get("HEMI_WORDS")
LEAD_IN_SECONDS = 15
RATE = 16000
posted: list[float] = []


class Server(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass

    def do_POST(self) -> None:
        sound = self.rfile.read(int(self.headers["content-length"]))
        posted.append(len(sound) / 2 / RATE)
        if self.path != "/api/words":
            return self.answer(404, {"problem": "not-found"})
        if USED_UP:
            return self.answer(429, {"problem": "used-up"})
        if not WORDS:
            return self.answer(200, {"text": f"{len(sound) / 2 / RATE:.1f} seconds"})
        told = subprocess.run(
            [
                *["curl", "-s", "-m", "60", "-X", "POST", "--data-binary", "@-", WORDS],
                *["-H", "content-type: application/octet-stream"],
                *["-H", f"x-test-key: {os.environ.get('HEMI_WORDS_KEY', '')}"],
            ],
            input=sound,
            capture_output=True,
            check=False,
        ).stdout
        self.answer(200, {"text": json.loads(told)["text"]})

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
            sound += file.readframes(file.getnframes()) + bytes(2 * RATE * 2)
    with wave.open(str(into), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(sound)
    return len(sound) / 2 / RATE


def main() -> None:
    recordings = [Path(a) for a in sys.argv[1:] if not a.startswith("--")]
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
            proxy={"server": proxy, "bypass": "127.0.0.1"} if proxy else None,
            ignore_https_errors=bool(proxy),
            viewport={"width": 1280, "height": 800},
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

        expect(page.locator("#cloud")).to_have_attribute("aria-checked", "false")
        page.click("#cloud")
        page.click("#confirm-yes")
        expect(page.locator("#cloud")).to_have_attribute("aria-checked", "true")
        assert not posted, "sound was posted before anyone pressed Listen"

        began = time.monotonic()
        page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
        expect(page.locator("#agree-text")).to_contain_text("Cloudflare")
        page.click("#agree-yes")
        shown = 0
        while time.monotonic() < began + seconds + (120 if USED_UP else 10):
            page.wait_for_timeout(500)
            turns = page.locator(".turn").all_inner_texts()
            for turn in turns[shown:]:
                clean = " ".join(turn.split())
                print(
                    f"  {time.monotonic() - began - LEAD_IN_SECONDS:5.1f} s into the talk: {clean}"
                )
            shown = len(turns)
            if USED_UP and shown and time.monotonic() > began + seconds:
                break
        page.locator("#listen-big:visible, #hearing-stop:visible, #mic:visible").first.click()
        page.wait_for_function("document.querySelector('#app').dataset.state === 'idle'")

        model = [url for url in fetched if "moonshine" in url]
        print(f"Stretches of speech posted: {[round(one, 1) for one in posted]} seconds")
        assert posted and shown, "nothing was heard"
        assert max(posted) <= 13, "a stretch longer than the cloud's 12 seconds was posted"
        if USED_UP:
            assert len(posted) == 1, "the page kept posting sound after the allowance was used up"
            assert model, "the page did not fall back to the speech model on the device"
            expect(page.locator("#cloud")).to_have_attribute("aria-checked", "false")
            expect(page.locator("#side-foot")).to_contain_text("stay on this device")
            print("Used up: the page said so, sent nothing more and went back to the device.")
        else:
            assert not model, "the speech model was downloaded although the cloud answered"
            print("The cloud answered every stretch, and no speech model was downloaded.")
        context.close()


if __name__ == "__main__":
    main()
