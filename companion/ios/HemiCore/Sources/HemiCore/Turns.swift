/// One finished stretch of talk by one voice, ready to show as a line of the
/// session and never changed afterwards.
public struct Turn: Identifiable, Equatable, Sendable {
    public let id: Int
    public var voice: Voice
    public var text: String
    /// Seconds from the start of the session.
    public var start: Double
    /// False when the speaker model was not clear about whose voice this was.
    public var sure: Bool
}

/// Hands the transcript out as turns that are final.
///
/// The transcript's last lines can still change: the newest one grows, and a
/// stray word can be given back to the voice around it. The screen that shows
/// a session cannot take a line back, so this waits until a line is safe. A
/// long stretch by one voice is handed out sentence by sentence, so the
/// screen does not sit still while someone tells a story.
public struct TurnWriter: Sendable {
    /// Hand out part of a line that is still growing once this many words wait.
    public var partAfterWords = 12
    /// Never hand out a part shorter than this.
    public var partAtLeast = 6
    /// With no sentence end in sight, cut after this many words anyway.
    public var cutAfterWords = 45

    /// How many words of each line (by its id) were handed out.
    private var given: [Int: Int] = [:]
    private var nextTurn = 0

    public init() {}

    /// The turns that became final since the last call. With `final` true the
    /// session has ended and everything left is handed out.
    public mutating func take(from lines: [Line], final: Bool = false) -> [Turn] {
        var turns: [Turn] = []
        for (index, line) in lines.enumerated() {
            let words = line.text.split(separator: " ")
            let done = min(given[line.id] ?? 0, words.count)
            let left = Array(words[done...])
            let isLast = index == lines.count - 1
            // One unsure word just before the newest line may still be given
            // back to the voice around it. Wait and see.
            if !final, index == lines.count - 2, line.wordCount == 1, !line.sure { break }

            var count = left.count
            if isLast, !final {
                count = 0
                if left.count >= partAfterWords {
                    let ends = left.indices.filter { index in
                        index + 1 >= partAtLeast && Self.endsSentence(left[index]) && index + 1 < left.count
                    }
                    if let end = ends.last {
                        count = end + 1
                    } else if left.count >= cutAfterWords {
                        count = cutAfterWords * 2 / 3
                    }
                }
            }
            if count == 0 { continue }
            turns.append(
                Turn(
                    id: nextTurn, voice: line.voice, text: left[..<count].joined(separator: " "),
                    start: line.start, sure: line.sure))
            nextTurn += 1
            given[line.id] = done + count
        }
        return turns
    }

    /// The words of `lines` that have not been handed out yet.
    public func waiting(in lines: [Line]) -> String {
        lines.compactMap { line -> String? in
            let words = line.text.split(separator: " ")
            let done = min(given[line.id] ?? 0, words.count)
            return done < words.count ? words[done...].joined(separator: " ") : nil
        }.joined(separator: " ")
    }

    private static func endsSentence(_ word: Substring) -> Bool {
        word.hasSuffix(".") || word.hasSuffix("?") || word.hasSuffix("!")
    }
}
