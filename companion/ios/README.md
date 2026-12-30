# Hemi for iPhone

A first, small iPhone app. It does one thing: it listens, and shows what people say and who said it while they talk. It exists to find out whether Hemi hears better as a real app than as a web page.

Everything runs on the iPhone. Sound is never saved and never sent anywhere. The words stay on the screen until you listen again or close the app.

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
2. The first time, wait for "Setting up". This can take several minutes. Keep the app open.
3. Talk. Words show up about two seconds after they are said, first in gray, then under "Person 1", "Person 2" and so on once Hemi has worked out whose voice it was. "Someone" means Hemi could not tell.
4. Tap a "Person" label to type a name. The name is only a label for this session.
5. Tap the red square to stop. **Copy the transcript** puts it on the clipboard.

The small gray line above the stop button shows how much memory the app uses, and says so when it falls behind. If something goes wrong, the screen shows a message with a **Copy this message** button. Send that message when you report it.

If the speech model will not load, tap the three dots at the top right and choose **Half size**. It is half the download, but the library's makers warn that it does not load on some iPhones.

## How it works

| Part | File | What it does |
| --- | --- | --- |
| The screen | `Hemi/ListenScreen.swift`, `Hemi/HemiApp.swift` | What you see and tap. |
| The session | `Hemi/ListenModel.swift` | Runs one listening session and keeps the transcript in memory. |
| The microphone | `Hemi/Microphone.swift` | Takes sound from the iPhone into memory. |
| The models | `Hemi/Ears.swift` | Runs the two models through FluidAudio. The only file that knows about that library. |
| Who said what | `HemiCore/` | Joins word pieces into words and matches each word to a voice. Plain Swift with tests: run `swift test` inside `HemiCore`. |

Two models listen to the same sound:

- **Words:** NVIDIA Parakeet Unified 0.6B, English, with punctuation. License CC BY 4.0.
- **Voices:** NVIDIA Nemotron 3 Diarization, which tells up to eight voices apart and numbers them in the order they first speak. License OpenMDW 1.1.

Both are run by [FluidAudio](https://github.com/FluidInference/FluidAudio) (version 0.18.8), which downloads them from Hugging Face the first time.

A "Person 2" is only a label inside one session. This version does not recognise anyone from an earlier session and stores no voiceprints.

## Not done yet

- It has not been measured on a real group. The numbers in `TranscriptRules` are first guesses.
- English only.
- It stops when the iPhone is locked or another app takes over, so the screen is kept on while it listens.
- No remembered voices, no sessions list, no hand off to an AI. Those are in the web app and come here once listening is proven.
