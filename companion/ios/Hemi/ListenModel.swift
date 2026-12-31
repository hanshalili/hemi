import AVFoundation
import HemiCore
import UIKit

/// Runs one listening session and tells the page what was heard.
///
/// The page is Hemi's web app (`WebScreen`). This class speaks to it in the
/// messages the web app's own ears use: `state`, `preview`, `heard`, `recorded`,
/// `ended`, `notice` and `error` (see `receive` in `site/hemi.js`).
///
/// Sound never leaves this class: it goes from the microphone to the two
/// models in memory and is dropped. The page keeps the words of a finished
/// session on this iPhone, unless someone said stop.
@MainActor
final class ListenModel {
    /// The one session keeper, shared by the screen and the Action button.
    static let shared = ListenModel()

    /// Where messages for the page go. `WebScreen` sets this.
    var say: ([String: Any]) -> Void = { _ in } {
        didSet {
            hasPage = true
            guard pressWaiting else { return }
            pressWaiting = false
            pressMicrophone()
        }
    }
    private var hasPage = false
    private var pressWaiting = false

    private let ears = Ears()
    private let microphone = Microphone()
    private var transcript = Transcript()
    private var assembler = WordAssembler()
    private var timeline = SpeakerTimeline(voiceCount: Ears.voiceCount)
    private var writer = TurnWriter()
    private var loop: Task<Void, Never>?
    private var warming: Task<Void, Never>?
    private var listening = false
    private var wantStop = false
    private var interruptions: NSObjectProtocol?
    private var session = ""
    private var startedAt = Date()
    private var lastPreview = ""
    private var lastNotice = ""
    private var lastMoved = Date()
    private var samplesHeard = 0

    /// How long the page's start sound rings (`site/chime.js`).
    private static let startSound = Duration.milliseconds(650)

    /// Gets the models ready as soon as the app opens, so the first tap on
    /// the microphone does not have to wait for them. Nothing is listened to
    /// here. Only done when the models came inside the app: a download should
    /// not start before the owner asks for anything.
    func warmUp() {
        guard Ears.modelsInside, warming == nil, loop == nil else { return }
        warming = Task { [ears] in
            try? await ears.prepare(small: false) { _ in }
        }
    }

    /// Presses the page's microphone button, for the Action button. The page
    /// starts listening, or stops if it already was. If the app was only just
    /// opened, the press waits until the page is there.
    func pressMicrophone() {
        if hasPage { say(["type": "press"]) } else { pressWaiting = true }
    }

    /// Starts a session. The page asks for this when the owner presses the
    /// microphone. Hemi's start sound tells the people nearby.
    func start() {
        guard loop == nil else { return }
        wantStop = false
        listening = false
        transcript = Transcript()
        assembler = WordAssembler()
        timeline = SpeakerTimeline(voiceCount: Ears.voiceCount)
        writer = TurnWriter()
        session = UUID().uuidString
        lastPreview = ""
        lastNotice = ""
        samplesHeard = 0
        say(["type": "state", "state": "starting"])
        loop = Task { [weak self] in
            await self?.run()
            self?.loop = nil
        }
    }

    /// Stops listening, or gives up while the models are still getting ready.
    func stop() {
        wantStop = true
        if !listening { loop?.cancel() }
    }

    // MARK: - The session

    private func run() async {
        do {
            guard await Microphone.askPermission() else { throw MicrophoneError.notAllowed }

            // The first setup takes minutes. A locked screen would pause it.
            UIApplication.shared.isIdleTimerDisabled = true
            await warming?.value
            warming = nil
            let watch = watchTheDownload()
            defer { watch.cancel() }
            try await ears.prepare(small: false) { [weak self] update in
                Task { @MainActor in self?.show(update) }
            }
            try Task.checkCancellation()
            try await ears.begin()
            // The page plays its start sound when it hears "listening". iOS
            // silences sounds while an app only records, so the sound goes
            // first and the microphone opens right after it.
            say(["type": "state", "state": "listening"])
            try await Task.sleep(for: Self.startSound)
            startedAt = Date()
            try microphone.start()
        } catch {
            microphone.stop()
            UIApplication.shared.isIdleTimerDisabled = false
            if !(Task.isCancelled || wantStop) { fail(error) }
            say(["type": "state", "state": "idle"])
            return
        }

        watchForInterruptions()
        listening = true

        do {
            while !wantStop {
                // Half a second of sound at a time. If the models fall behind,
                // more has piled up by the next turn and goes in as one batch.
                let samples = microphone.box.take(atLeast: 8_000)
                if samples.isEmpty {
                    try? await Task.sleep(for: .milliseconds(100))
                    continue
                }
                showLevel(samples)
                take(try await ears.hear(samples))
            }
            microphone.stop()
            say(["type": "state", "state": "writing"])
            take(try await ears.hear(microphone.box.take()))
            take(try await ears.finish(), final: true)
        } catch {
            microphone.stop()
            // Keep what was heard so far.
            take(Heard(), final: true)
            fail(error)
        }
        listening = false
        stopWatchingForInterruptions()
        UIApplication.shared.isIdleTimerDisabled = false
        say(["type": "ended"])
        say(["type": "state", "state": "idle"])
    }

    private func take(_ heard: Heard, final: Bool = false) {
        timeline.append(heard.voices)
        transcript.hear(assembler.add(heard.pieces))
        if final { transcript.hear(assembler.finish()) }
        transcript.settle(with: timeline, final: final)
        timeline.forget(before: transcript.timelineNeededFrom)

        for turn in writer.take(from: transcript.lines, final: final) {
            var speaker = ""
            if case .person(let number) = turn.voice { speaker = "Person \(number)" }
            say([
                "type": "heard",
                "conversation": session,
                "id": "\(session)-\(turn.id)",
                "at": startedAt.addingTimeInterval(turn.start)
                    .formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
                "speaker": speaker,
                "text": turn.text,
                // A voice Hemi was not sure about is shown as a guess.
                "guess": !turn.sure && !speaker.isEmpty,
            ])
            lastPreview = ""
        }
        // Words that are heard but not yet a finished line.
        let coming = [writer.waiting(in: transcript.lines), transcript.waitingText, assembler.unfinished]
            .filter { !$0.isEmpty }.joined(separator: " ")
        if coming != lastPreview {
            lastPreview = coming
            say(["type": "preview", "text": coming])
        }
    }

    // MARK: - Telling the page what is going on

    /// How long the session has run and how loud it is, for the time under
    /// the record button and the glow around it.
    private func showLevel(_ samples: [Float]) {
        samplesHeard += samples.count
        let loudest = samples.reduce(Float(0)) { max($0, abs($1)) }
        say([
            "type": "recorded",
            "seconds": Double(samplesHeard) / 16_000,
            "level": Double(min(1, loudest)),
        ])
    }

    private func notice(_ text: String) {
        guard text != lastNotice else { return }
        lastNotice = text
        say(["type": "notice", "text": text])
    }

    /// Only a build without the models inside downloads anything.
    private func show(_ update: Preparing) {
        guard !listening else { return }
        let what = update.step == .words ? "the speech model" : "the voice model"
        if let fraction = update.fraction, fraction < 1 {
            if fraction > 0 { lastMoved = Date() }
            notice(
                update.connecting
                    ? "Reaching the model store."
                    : "Getting \(what): \(Int(fraction * 100))%. Keep Hemi open.")
        } else {
            lastMoved = .distantFuture
            notice("Setting up \(what). The first time takes a few minutes. Keep Hemi open.")
        }
    }

    /// Says so when a download has brought nothing for half a minute.
    private func watchTheDownload() -> Task<Void, Never> {
        lastMoved = Ears.modelsInside ? .distantFuture : Date()
        return Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                guard let self, !Task.isCancelled else { return }
                let quiet = Int(Date().timeIntervalSince(self.lastMoved))
                if quiet >= 30 {
                    self.notice(
                        "Nothing has arrived for \(quiet / 10 * 10) seconds. Check that this iPhone is on Wi-Fi. Hemi keeps trying. Press stop to give up.")
                }
            }
        }
    }

    private func fail(_ error: Error) {
        let detail = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        let kind = String(describing: type(of: error))
        say([
            "type": "error",
            "text": "\(detail) To report this, send: \"\(kind): \(String(describing: error).prefix(200))\".",
        ])
    }

    // MARK: - Calls, alarms and other things that take the microphone away

    private func watchForInterruptions() {
        interruptions = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            guard raw == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor in self?.stop() }
        }
    }

    private func stopWatchingForInterruptions() {
        if let interruptions { NotificationCenter.default.removeObserver(interruptions) }
        interruptions = nil
    }
}
