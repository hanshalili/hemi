import AVFoundation
import FluidAudio

enum MicrophoneError: LocalizedError {
    case notAllowed
    case noInput

    var errorDescription: String? {
        switch self {
        case .notAllowed:
            return "Hemi may not use the microphone. Turn it on in Settings, Hemi, Microphone."
        case .noInput:
            return "This iPhone gave Hemi no microphone to listen with."
        }
    }
}

/// Sound that has come in from the microphone and is waiting for the models.
/// The microphone fills it on its own thread, so it is guarded by a lock.
final class SoundBox: @unchecked Sendable {
    private let lock = NSLock()
    private var samples: [Float] = []

    func add(_ more: [Float]) {
        lock.lock()
        samples.append(contentsOf: more)
        lock.unlock()
    }

    /// Hands over everything waiting, or nothing if there is less than `atLeast`.
    func take(atLeast: Int = 0) -> [Float] {
        lock.lock()
        defer { lock.unlock() }
        guard samples.count >= atLeast, !samples.isEmpty else { return [] }
        let taken = samples
        samples = []
        return taken
    }
}

/// The iPhone's microphone. Sound goes into a `SoundBox` in memory, as 16 kHz
/// single-channel samples. Nothing is ever written to a file.
final class Microphone {
    let box = SoundBox()
    private let engine = AVAudioEngine()
    private let converter = AudioConverter()
    private var running = false

    static func askPermission() async -> Bool {
        await AVAudioApplication.requestRecordPermission()
    }

    func start() throws {
        guard !running else { return }
        let session = AVAudioSession.sharedInstance()
        // "Measurement" asks iOS for the sound as it is, without the tidying
        // it does for phone calls, which is what speech models are trained on.
        try session.setCategory(.record, mode: .measurement)
        try session.setActive(true, options: .notifyOthersOnDeactivation)

        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw MicrophoneError.noInput }

        let box = self.box
        let converter = self.converter
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
            if let samples = try? converter.resampleBuffer(buffer) {
                box.add(samples)
            }
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            throw error
        }
        running = true
    }

    func stop() {
        guard running else { return }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        running = false
    }
}
