import AVFoundation
import CoreML
import FluidAudio
import HemiCore

/// What the two models made of one stretch of sound.
struct Heard: Sendable {
    /// Word pieces from the speech model, with their times.
    var pieces: [HeardPiece] = []
    /// New rows for the speaker timeline: `voiceCount` numbers every 10 ms.
    var voices: [Float] = []
}

/// What `Ears.prepare` is doing, for the screen to show.
struct Preparing: Sendable {
    enum Step: Sendable { case words, voices }
    let step: Step
    /// 0 to 1 while downloading, nil while the iPhone gets a model ready.
    let fraction: Double?
}

enum EarsError: LocalizedError {
    case notReady
    case noBuffer

    var errorDescription: String? {
        switch self {
        case .notReady: return "The models are not loaded yet."
        case .noBuffer: return "Could not make room for the sound."
        }
    }
}

/// The only file that knows about FluidAudio, the library that runs the models.
///
/// Two models listen to the same sound, both on this iPhone:
/// - Parakeet Unified (NVIDIA) turns it into words.
/// - Nemotron 3 Diarization (NVIDIA) says which of up to eight voices is talking.
///
/// Everything this actor hands out is one of Hemi's own types, so the rest of
/// the app does not change if a model is swapped.
actor Ears {
    static let voiceCount = 8

    private var words: StreamingUnifiedAsrManager?
    private var voices: Nemotron3Diarizer?
    private var loadedSmall: Bool?

    /// 16 kHz, one channel: what both models expect.
    private let format = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!

    /// Downloads the models the first time (kept on the iPhone afterwards) and
    /// loads them. `small` picks the half-size speech model, which FluidAudio
    /// warns may fail to load on some iPhones.
    func prepare(small: Bool, progress: @escaping @Sendable (Preparing) -> Void) async throws {
        if loadedSmall == small, words != nil, voices != nil { return }
        await words?.cleanup()
        words = nil
        voices = nil
        loadedSmall = nil

        progress(Preparing(step: .words, fraction: 0))
        let speech = StreamingUnifiedAsrManager(encoderPrecision: small ? .int8 : .fp16)
        try await speech.loadModels(
            progressHandler: { update in
                progress(Preparing(step: .words, fraction: Self.fraction(of: update)))
            })

        progress(Preparing(step: .voices, fraction: 0))
        // The preset FluidAudio recommends for iPhones: about 95 MB, and it
        // runs fully on the Neural Engine, leaving the graphics chip alone.
        guard let preset = Nemotron3Config.preset(named: "fast32-split-w8a8") else {
            throw EarsError.notReady
        }
        let models = try await Nemotron3Models.loadFromHuggingFace(
            config: preset,
            computeUnits: .cpuAndNeuralEngine,
            progressHandler: { update in
                progress(Preparing(step: .voices, fraction: Self.fraction(of: update)))
            })

        words = speech
        voices = Nemotron3Diarizer(config: preset, models: models)
        loadedSmall = small
    }

    /// Clears what the models remember, ready for a new session.
    func begin() async throws {
        guard let words, let voices else { throw EarsError.notReady }
        try await words.reset()
        voices.reset()
    }

    /// Gives both models the next stretch of sound (16 kHz, one channel).
    func hear(_ samples: [Float]) async throws -> Heard {
        guard let words, let voices else { throw EarsError.notReady }
        guard !samples.isEmpty else { return Heard() }

        try await words.appendAudio(try buffer(of: samples))
        try await words.processBufferedAudio()
        let pieces = await words.consumeTokenTimings().map(Self.piece)

        voices.appendAudio(samples)
        let rows = try voices.processBufferedAudio().flatMap(\.probabilities)
        return Heard(pieces: pieces, voices: rows)
    }

    /// Call when listening stops, to get what was still in the pipes.
    func finish() async throws -> Heard {
        guard let words, let voices else { throw EarsError.notReady }
        _ = try await words.finish()
        let pieces = await words.consumeTokenTimings().map(Self.piece)
        let rows = try voices.finishStream().flatMap(\.probabilities)
        return Heard(pieces: pieces, voices: rows)
    }

    private func buffer(of samples: [Float]) throws -> AVAudioPCMBuffer {
        guard
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
            let channel = buffer.floatChannelData?[0]
        else { throw EarsError.noBuffer }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { source in
            channel.update(from: source.baseAddress!, count: samples.count)
        }
        return buffer
    }

    private static func piece(_ timing: TokenTiming) -> HeardPiece {
        HeardPiece(text: timing.token, start: timing.startTime, end: timing.endTime)
    }

    private static func fraction(of update: DownloadProgress) -> Double? {
        if case .compiling = update.phase { return nil }
        return update.fractionCompleted
    }
}
