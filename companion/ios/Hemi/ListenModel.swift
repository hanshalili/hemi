import AVFoundation
import HemiCore
import SwiftUI
import UIKit

/// One voice in the session and how much it has said.
struct Talker: Identifiable, Equatable {
    let voice: Voice
    let words: Int
    var id: Voice { voice }
}

/// Everything the screen shows, and the loop that keeps it up to date.
///
/// Sound, words and voices live in memory only. Closing the app, or starting a
/// new session, forgets them. Nothing is saved and nothing is sent anywhere.
@MainActor
final class ListenModel: ObservableObject {
    enum Stage: Equatable {
        case idle
        case preparing(String, Double?)
        case listening
        case finishing
        case failed(String)
    }

    @Published private(set) var stage: Stage = .idle
    @Published private(set) var lines: [Line] = []
    @Published private(set) var waitingText = ""
    @Published private(set) var talkers: [Talker] = []
    @Published private(set) var heardSeconds = 0.0
    @Published private(set) var behindSeconds = 0.0
    @Published private(set) var memoryMB = 0
    /// Names the owner typed for a voice. They last for this session only.
    @Published var names: [Int: String] = [:]

    private let ears = Ears()
    private let microphone = Microphone()
    private var transcript = Transcript()
    private var assembler = WordAssembler()
    private var timeline = SpeakerTimeline(voiceCount: Ears.voiceCount)
    private var loop: Task<Void, Never>?
    private var wantStop = false
    private var interruptions: NSObjectProtocol?

    var hasTranscript: Bool { !lines.isEmpty || !waitingText.isEmpty }

    var transcriptText: String { transcript.text(names: names) }

    func name(of voice: Voice) -> String { Transcript.name(of: voice, names: names) }

    /// Starts a session. Only call after the owner confirmed that everyone
    /// present agreed to Hemi listening.
    func start(smallModel: Bool) {
        guard loop == nil else { return }
        wantStop = false
        clear()
        stage = .preparing("Getting ready", nil)
        loop = Task { [weak self] in
            await self?.run(smallModel: smallModel)
            self?.loop = nil
        }
    }

    func stop() {
        guard stage == .listening else { return }
        wantStop = true
        stage = .finishing
    }

    func clear() {
        transcript = Transcript()
        assembler = WordAssembler()
        timeline = SpeakerTimeline(voiceCount: Ears.voiceCount)
        names = [:]
        heardSeconds = 0
        behindSeconds = 0
        publish()
    }

    // MARK: - The session

    private func run(smallModel: Bool) async {
        do {
            guard await Microphone.askPermission() else { throw MicrophoneError.notAllowed }

            // The first download takes minutes. A locked screen would pause it.
            UIApplication.shared.isIdleTimerDisabled = true
            try await ears.prepare(small: smallModel) { [weak self] update in
                Task { @MainActor in self?.show(update) }
            }
            stage = .preparing("Starting", nil)
            try await ears.begin()
            try microphone.start()
        } catch {
            microphone.stop()
            UIApplication.shared.isIdleTimerDisabled = false
            fail(error)
            return
        }

        watchForInterruptions()
        stage = .listening
        let started = Date()
        var samplesHeard = 0

        do {
            while !wantStop {
                // Half a second of sound at a time. If the models fall behind,
                // more has piled up by the next turn and goes in as one batch.
                let samples = microphone.box.take(atLeast: 8_000)
                if samples.isEmpty {
                    try? await Task.sleep(for: .milliseconds(100))
                    continue
                }
                take(try await ears.hear(samples))
                samplesHeard += samples.count
                heardSeconds = Double(samplesHeard) / 16_000
                behindSeconds = max(Date().timeIntervalSince(started) - heardSeconds, 0)
                memoryMB = Self.memoryInUse()
            }

            microphone.stop()
            let rest = microphone.box.take()
            take(try await ears.hear(rest))
            take(try await ears.finish(), final: true)
            heardSeconds = Double(samplesHeard + rest.count) / 16_000
            behindSeconds = 0
            stage = .idle
        } catch {
            microphone.stop()
            // Keep what was heard so far on screen.
            take(Heard(), final: true)
            fail(error)
        }
        stopWatchingForInterruptions()
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func take(_ heard: Heard, final: Bool = false) {
        timeline.append(heard.voices)
        transcript.hear(assembler.add(heard.pieces))
        if final { transcript.hear(assembler.finish()) }
        transcript.settle(with: timeline, final: final)
        timeline.forget(before: transcript.timelineNeededFrom)
        publish()
    }

    private func publish() {
        lines = transcript.lines
        talkers = transcript.voices.map { Talker(voice: $0.voice, words: $0.words) }
        let unfinished = assembler.unfinished
        waitingText = [transcript.waitingText, unfinished].filter { !$0.isEmpty }.joined(separator: " ")
    }

    private func show(_ update: Preparing) {
        guard case .preparing = stage else { return }
        let what = update.step == .words ? "the speech model" : "the voice model"
        if let fraction = update.fraction, fraction < 1 {
            stage = .preparing("Getting \(what)", fraction)
        } else {
            stage = .preparing("Setting up \(what). The first time takes a few minutes.", nil)
        }
    }

    private func fail(_ error: Error) {
        let detail = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        let kind = String(describing: type(of: error))
        stage = .failed("\(detail)\n\nTo report this, send: \(kind): \(String(describing: error).prefix(300))")
    }

    func dismissFailure() {
        if case .failed = stage { stage = .idle }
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

    /// How much memory the app is using, in MB. iOS closes an app that uses
    /// too much, so this is shown while listening to help find problems.
    private static func memoryInUse() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? Int(info.phys_footprint / 1_048_576) : 0
    }
}
