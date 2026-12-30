import HemiCore
import SwiftUI
import UIKit

/// The one screen of the app.
struct ListenScreen: View {
    @StateObject private var model = ListenModel()
    @AppStorage("hemi.smallModel") private var smallModel = false
    @State private var askingConsent = false
    @State private var renaming: Int?
    @State private var typedName = ""
    @State private var copied = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                content
                footer
            }
        }
        .alert("Has everyone here agreed to Hemi listening?", isPresented: $askingConsent) {
            Button("Everyone agreed") { model.start(smallModel: smallModel) }
            Button("Not yet", role: .cancel) {}
        } message: {
            Text("Hemi shows what people say on this screen. Sound and words stay on this iPhone and are forgotten when you close the app.")
        }
        .alert("Who is this?", isPresented: renamingShown) {
            TextField("Name", text: $typedName)
            Button("Save") {
                if let renaming { model.names[renaming] = typedName }
                renaming = nil
            }
            Button("Cancel", role: .cancel) { renaming = nil }
        } message: {
            Text("The name is only a label for this session. Hemi does not remember the voice.")
        }
    }

    // MARK: - Top

    private var header: some View {
        HStack(spacing: 10) {
            HemiFace(size: 28)
            Text("Hemi").font(.headline)
            Spacer()
            if model.stage == .listening {
                Text(clock(model.heardSeconds))
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
            } else if model.stage == .idle {
                Menu {
                    Picker("Speech model", selection: $smallModel) {
                        Text("Full size (1.2 GB download)").tag(false)
                        Text("Half size (600 MB, may not load)").tag(true)
                    }
                    if model.hasTranscript {
                        Button("Forget this session", role: .destructive) { model.clear() }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle").font(.title3)
                }
                .tint(.white)
                .accessibilityLabel("Options")
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    // MARK: - Middle

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .preparing(let message, let fraction):
            preparing(message, fraction)
        case .failed(let message):
            failed(message)
        case .idle where !model.hasTranscript:
            welcome
        default:
            transcript
        }
    }

    private var welcome: some View {
        VStack(spacing: 18) {
            Spacer()
            HemiFace(size: 140)
            Text("Listen").font(.largeTitle.bold())
            Text("Hemi writes down what people say and who said it, as they talk. Nothing leaves this iPhone.")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 36)
            Spacer()
            Text(Ears.modelsInside && !smallModel
                ? "The first time, Hemi takes a few minutes to set up its two models."
                : "The first time, Hemi downloads its two models: about \(smallModel ? "700 MB" : "1.3 GB"). Use Wi-Fi.")
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 36)
        }
    }

    private func preparing(_ message: String, _ fraction: Double?) -> some View {
        VStack(spacing: 18) {
            Spacer()
            HemiFace(size: 96)
            Text(message)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 36)
            if let fraction {
                ProgressView(value: min(max(fraction, 0), 1))
                    .tint(.white)
                    .padding(.horizontal, 60)
                Text(String(format: "%.1f%%", min(max(fraction, 0), 1) * 100))
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(.secondary)
            } else {
                ProgressView().tint(.white)
            }
            if model.quietSeconds > 0 {
                Text("Nothing has arrived for \(model.quietSeconds) seconds. Check that this iPhone is on Wi-Fi and can open websites. Hemi keeps trying.")
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.orange)
                    .padding(.horizontal, 36)
                Button("Stop trying") { model.cancelPreparing() }
                    .buttonStyle(.bordered)
                    .tint(.white)
            }
            Text("Keep Hemi open until it starts listening.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            Spacer()
        }
    }

    private func failed(_ message: String) -> some View {
        ScrollView {
            VStack(spacing: 16) {
                HemiFace(size: 72).padding(.top, 40)
                Text("Hemi could not listen").font(.title3.bold())
                Text(message)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                Button("Copy this message") { UIPasteboard.general.string = message }
                    .buttonStyle(.bordered)
                    .tint(.white)
                Button("OK") { model.dismissFailure() }
                    .buttonStyle(.borderedProminent)
                    .tint(.white)
                    .foregroundStyle(.black)
            }
            .padding(.horizontal, 28)
        }
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if !model.talkers.isEmpty { talkers }
                    ForEach(model.lines) { line in
                        lineView(line)
                    }
                    if !model.waitingText.isEmpty {
                        // Heard, but the voice model has not caught up yet.
                        Text(model.waitingText)
                            .foregroundStyle(.secondary)
                            .italic()
                            .accessibilityLabel("Still deciding who said: \(model.waitingText)")
                    } else if model.lines.isEmpty {
                        Text(model.stage == .listening ? "Listening. Words show up a couple of seconds after they are said." : "")
                            .foregroundStyle(.secondary)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 8)
            }
            .onChange(of: model.lines) { proxy.scrollTo("end", anchor: .bottom) }
            .onChange(of: model.waitingText) { proxy.scrollTo("end", anchor: .bottom) }
        }
    }

    private var talkers: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(model.talkers) { talker in
                    Text("\(model.name(of: talker.voice)) · \(talker.words)")
                        .font(.footnote.weight(.medium))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(color(of: talker.voice).opacity(0.22), in: Capsule())
                        .foregroundStyle(color(of: talker.voice))
                        .accessibilityLabel("\(model.name(of: talker.voice)), \(talker.words) words")
                }
            }
        }
    }

    private func lineView(_ line: Line) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                if case .person(let number) = line.voice {
                    Button(model.name(of: line.voice)) {
                        typedName = model.names[number] ?? ""
                        renaming = number
                    }
                    .font(.subheadline.weight(.semibold))
                    .tint(color(of: line.voice))
                    .accessibilityHint("Type a name for this voice")
                } else {
                    Text(model.name(of: line.voice))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(color(of: line.voice))
                }
                Text(clock(line.start))
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.tertiary)
            }
            Text(line.text)
                .font(.body)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: - Bottom

    @ViewBuilder private var footer: some View {
        VStack(spacing: 10) {
            switch model.stage {
            case .listening:
                Text(status)
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(model.behindSeconds > 10 ? Color.orange : Color.secondary)
                Button { model.stop() } label: { StopSymbol() }
                    .accessibilityLabel("Stop listening")
            case .finishing:
                ProgressView().tint(.white)
                Text("Finishing the last words").font(.footnote).foregroundStyle(.secondary)
            case .idle:
                if model.hasTranscript {
                    Button(copied ? "Copied" : "Copy the transcript") {
                        UIPasteboard.general.string = model.transcriptText
                        copied = true
                        Task {
                            try? await Task.sleep(for: .seconds(2))
                            copied = false
                        }
                    }
                    .buttonStyle(.bordered)
                    .tint(.white)
                }
                Button { askingConsent = true } label: { MicSymbol() }
                    .accessibilityLabel(model.hasTranscript ? "Listen again. This forgets the session on screen." : "Listen")
                if model.hasTranscript {
                    Text("Listening again forgets this session.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Text("Speech and voice models by NVIDIA (Parakeet, Nemotron), run with FluidAudio.")
                    .font(.caption2)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.tertiary)
                    .padding(.horizontal, 30)
            case .preparing, .failed:
                EmptyView()
            }
        }
        .padding(.top, 10)
        .padding(.bottom, 14)
        .frame(maxWidth: .infinity)
    }

    private var status: String {
        var parts: [String] = []
        if model.behindSeconds > 10 { parts.append("\(Int(model.behindSeconds)) s behind") }
        if model.memoryMB > 0 { parts.append("\(model.memoryMB) MB") }
        return parts.joined(separator: " · ")
    }

    // MARK: - Small helpers

    private var renamingShown: Binding<Bool> {
        Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
    }

    private func clock(_ seconds: Double) -> String {
        let whole = Int(max(seconds, 0))
        return String(format: "%d:%02d", whole / 60, whole % 60)
    }

    private func color(of voice: Voice) -> Color {
        let colors: [Color] = [.cyan, .orange, .green, .pink, .yellow, .purple, .mint, .indigo]
        switch voice {
        case .person(let number): return colors[(max(number, 1) - 1) % colors.count]
        case .someone: return .gray
        }
    }
}

/// The round microphone button that starts listening.
private struct MicSymbol: View {
    var body: some View {
        ZStack {
            Circle().strokeBorder(.white, lineWidth: 3).frame(width: 84, height: 84)
            Image(systemName: "mic.fill").font(.system(size: 30)).foregroundStyle(.white)
        }
    }
}

/// The stop button: a white ring with a red rounded square, like the one in
/// Apple's Voice Memos.
private struct StopSymbol: View {
    var body: some View {
        ZStack {
            Circle().strokeBorder(.white, lineWidth: 4).frame(width: 84, height: 84)
            RoundedRectangle(cornerRadius: 8).fill(.red).frame(width: 34, height: 34)
        }
    }
}
