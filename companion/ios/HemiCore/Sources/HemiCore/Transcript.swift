import Foundation

/// Whose voice a line is in.
public enum Voice: Hashable, Sendable {
    /// The voice the speaker model heard first is 1, the next new voice 2, and
    /// so on. This is a label for one session, not a person Hemi knows.
    case person(Int)
    /// Hemi could not tell. It says so instead of guessing a name.
    case someone
}

/// One thing one voice said without a long pause.
public struct Line: Identifiable, Equatable, Sendable {
    public let id: Int
    public var voice: Voice
    public var text: String
    public var start: Double
    public var end: Double
    public var wordCount: Int
    /// False when the speaker model was not clear about whose voice this was.
    public var sure: Bool
}

/// The numbers the transcript's rules use. They are guesses to be tuned on
/// real recordings, and are kept in one place so that is easy.
public struct TranscriptRules: Sendable {
    /// A voice counts as the speaker of a word when, on average, the speaker
    /// model has it talking at least this much during the word.
    public var heardAtLeast: Float = 0.35
    /// Above this the speaker model was clear.
    public var sureAtLeast: Float = 0.6
    /// The speech model marks a word slightly after it began, so look this far
    /// back before the word, and a little after it.
    public var lookBack: Double = 0.24
    public var lookAhead: Double = 0.08
    /// When nobody seems to be talking during a word, it goes to the voice
    /// that just spoke if that was less than this long ago.
    public var carryOver: Double = 1.0
    /// A pause this long starts a new line, even for the same voice.
    public var newLineAfter: Double = 2.0
    /// A single unsure word between two lines of one voice, all within this
    /// long, is given back to that voice.
    public var strayWordWithin: Double = 1.5

    public init() {}
}

/// Turns words and the speaker timeline into lines of "who said what".
///
/// Words arrive about two seconds after they are said, and the speaker model is
/// about a second slower. So a new word first waits, shown as "still deciding",
/// and becomes part of a line once the speaker model has caught up with it.
public struct Transcript: Sendable {
    public private(set) var lines: [Line] = []
    public private(set) var waiting: [HeardWord] = []
    public var rules: TranscriptRules

    private var nextLine = 0
    private var lastWordEnd = 0.0

    public init(rules: TranscriptRules = TranscriptRules()) {
        self.rules = rules
    }

    /// The words Hemi has heard but not yet matched to a voice.
    public var waitingText: String {
        waiting.map(\.text).joined(separator: " ")
    }

    /// Voices in the order they first spoke, with how many words each has said.
    public var voices: [(voice: Voice, words: Int)] {
        var order: [Voice] = []
        var counts: [Voice: Int] = [:]
        for line in lines {
            if counts[line.voice] == nil { order.append(line.voice) }
            counts[line.voice, default: 0] += line.wordCount
        }
        return order.map { ($0, counts[$0] ?? 0) }
    }

    /// The speaker timeline is not needed before this moment any more.
    public var timelineNeededFrom: Double {
        (waiting.first?.start ?? lastWordEnd) - rules.lookBack - 1
    }

    public mutating func hear(_ words: [HeardWord]) {
        waiting.append(contentsOf: words)
        if let last = words.last { lastWordEnd = max(lastWordEnd, last.end) }
    }

    /// Matches waiting words to voices, as far as the speaker model has got.
    /// With `final` true, listening has stopped and every word is placed now.
    public mutating func settle(with timeline: SpeakerTimeline, final: Bool = false) {
        var placed = 0
        for word in waiting {
            let from = max(word.start - rules.lookBack, 0)
            let to = word.end + rules.lookAhead
            guard final || timeline.coveredSeconds >= to else { break }
            place(word, activity: timeline.activity(from: from, to: to))
            placed += 1
        }
        waiting.removeFirst(placed)
    }

    /// The transcript as plain text, for copying. `names` are what the owner
    /// typed for a voice in this session.
    public func text(names: [Int: String] = [:]) -> String {
        lines.map { "\(Self.name(of: $0.voice, names: names)): \($0.text)" }.joined(separator: "\n")
    }

    public static func name(of voice: Voice, names: [Int: String] = [:]) -> String {
        switch voice {
        case .person(let number):
            let typed = names[number]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return typed.isEmpty ? "Person \(number)" : typed
        case .someone:
            return "Someone"
        }
    }

    // MARK: - Placing one word

    private mutating func place(_ word: HeardWord, activity: [Float]?) {
        var voice = Voice.someone
        var sure = false
        if let activity, let best = activity.indices.max(by: { activity[$0] < activity[$1] }),
            activity[best] >= rules.heardAtLeast
        {
            voice = .person(best + 1)
            sure = activity[best] >= rules.sureAtLeast
        } else if let last = lines.last, word.start - last.end < rules.carryOver {
            // Nobody stood out. The speech model often marks a word a moment
            // late, after its speaker has gone quiet, so stay with that voice.
            voice = last.voice
        }

        if let last = lines.indices.last, lines[last].voice == voice,
            word.start - lines[last].end < rules.newLineAfter
        {
            lines[last].text += " " + word.text
            lines[last].end = max(lines[last].end, word.end)
            lines[last].wordCount += 1
            lines[last].sure = lines[last].sure && sure
        } else {
            lines.append(
                Line(
                    id: nextLine, voice: voice, text: word.text, start: word.start, end: word.end,
                    wordCount: 1, sure: sure))
            nextLine += 1
            giveBackStrayWord()
        }
    }

    /// Looks back once a new line has started. If the line before it is one
    /// unsure word, and the lines on both sides of that word are the same
    /// voice talking without a real pause, the word was most likely theirs.
    private mutating func giveBackStrayWord() {
        let count = lines.count
        guard count >= 3 else { return }
        let before = lines[count - 3]
        let stray = lines[count - 2]
        let after = lines[count - 1]
        guard stray.wordCount == 1, !stray.sure, before.voice == after.voice,
            after.start - before.end < rules.strayWordWithin
        else { return }
        var joined = before
        joined.text += " " + stray.text + " " + after.text
        joined.end = after.end
        joined.wordCount += 1 + after.wordCount
        joined.sure = before.sure && after.sure
        lines.removeLast(3)
        lines.append(joined)
    }
}
