# Hemi for iPhone

Hemi's web app, inside a real iPhone app, with better ears. The screens are the same pages as [hemi.computer/app](https://hemi.computer/app), copied into the app. The listening is done by two larger models that run on the iPhone, which a web page cannot hold.

Sound is never saved and never sent anywhere. The words stay in the app, and are only kept after you close it if you turn on keeping, as on the website.

## What you need

- A Mac with Xcode 16 or newer. Xcode is Apple's free app for building apps.
- An iPhone with iOS 18 or newer, and its cable.
- Your normal Apple account. You do not need to pay for the Apple Developer Program to try the app on your own iPhone.
- Wi-Fi on the Mac the first time you build. Xcode then runs `get-models.sh`, which downloads Hemi's two models (about 1.3 GB) into a `Models` folder and packs them inside the app, so the iPhone downloads nothing. The first build takes a few minutes longer because of it.

With a free Apple account the app stops opening after 7 days. Run it from Xcode again to renew it.

## Put it on your iPhone

1. On the Mac, open the folder `companion/ios` and double-click **Hemi.xcodeproj**. Xcode opens.
2. Wait while Xcode fetches a library called FluidAudio. The top of the window says "Resolving packages" while it does.
3. In the left column, click the blue **Hemi** icon at the very top. In the middle, click **Hemi** under "Targets", then the **Signing & Capabilities** tab.
4. Next to **Team**, pick your name. If it only says "Add an Account…", pick that, sign in with your Apple account, close the window, then pick your name.
5. If Xcode shows a red message about the "bundle identifier", change the text next to **Bundle Identifier** by adding a few letters at the end, for example `computer.hemi.listen.hans`.
6. Plug the iPhone into the Mac. On the iPhone tap **Trust** if it asks.
7. The first time only, the iPhone needs Developer Mode: on the iPhone open **Settings, Privacy & Security, Developer Mode**, turn it on, and let the iPhone restart. The switch only appears after the iPhone has been plugged in with Xcode open.
8. At the top middle of Xcode, click the device name next to "Hemi" and choose your iPhone.
9. Press the **Play** button at the top left, the triangle. The first build takes a few minutes.
10. The first time, the iPhone says the developer is not trusted. On the iPhone open **Settings, General, VPN & Device Management**, tap your Apple account, and tap **Trust**. Then press Play in Xcode again.

## Try it

1. Tap the microphone. Hemi asks whether everyone present agreed. Only say yes if they did.
2. The first time, "Waking up" can take a few minutes while the iPhone gets the models ready. Keep the app open. Later starts are quick.
3. Talk. Words show in gray while they are being heard, and become a line with "Person 1", "Person 2" and so on once that person stops or finishes a sentence. "Someone" means Hemi could not tell whose voice it was, and a "?" after a name means it was not sure.
4. Under the transcript, Hemi works out the ideas and who raised them. **Hand off** makes a prompt to paste into the AI you use.
5. Tap the red square to stop.

If something goes wrong, a message appears with a line that starts "To report this, send". Send that line when you report it.

## How it works

| Part | File | What it does |
| --- | --- | --- |
| The screen | `Hemi/WebScreen.swift`, `Hemi/HemiApp.swift` | Shows the web app's pages from `../src/hemi/site/` and connects them to the session. |
| The session | `Hemi/ListenModel.swift` | Runs one listening session and tells the page what was heard. |
| The microphone | `Hemi/Microphone.swift` | Takes sound from the iPhone into memory. |
| The models | `Hemi/Ears.swift` | Runs the two models through FluidAudio. The only file that knows about that library. |
| Who said what | `HemiCore/` | Joins word pieces into words, matches each word to a voice, and hands finished lines to the page. Plain Swift with tests: run `swift test` inside `HemiCore`. |

Two models listen to the same sound:

- **Words:** NVIDIA Parakeet Unified 0.6B, English, with punctuation. License CC BY 4.0.
- **Voices:** NVIDIA Nemotron 3 Diarization, which tells up to eight voices apart and numbers them in the order they first speak. License OpenMDW 1.1.

Both are run by [FluidAudio](https://github.com/FluidInference/FluidAudio) (version 0.18.8), and `get-models.sh` packs them inside the app when Xcode builds it.

A "Person 2" is only a label inside one session. This version does not recognise anyone from an earlier session and stores no voiceprints.

## Not done yet

- It has not been measured on a real group. The numbers in `TranscriptRules` are first guesses.
- English only.
- It stops when the iPhone is locked or another app takes over, so the screen is kept on while it listens.
- It has not been seen listening on a real iPhone yet.
- No remembered voices: the page's Voices entry is hidden in the app.
- The page's chimes are probably silent while the microphone is on.
- The app no longer shows the credit to NVIDIA and FluidAudio on screen. It must before the app is given to anyone else (Parakeet's license asks for it).
