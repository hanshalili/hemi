import Foundation

/// A piece of a word as the speech model gives it out, with the moment it was heard.
///
/// Times are seconds since listening started. A piece that begins a new word
/// starts with a space, which is how the model marks word boundaries.
public struct HeardPiece: Equatable, Sendable {
    public let text: String
    public let start: Double
    public let end: Double

    public init(text: String, start: Double, end: Double) {
        self.text = text
        self.start = start
        self.end = end
    }
}

/// One whole word and when it was said, in seconds since listening started.
public struct HeardWord: Equatable, Sendable {
    public let text: String
    public let start: Double
    public let end: Double

    public init(text: String, start: Double, end: Double) {
        self.text = text
        self.start = start
        self.end = end
    }
}

/// Joins the model's word pieces into whole words.
///
/// Pieces arrive a second or so at a time, and a batch can end in the middle of
/// a word. The last word is therefore held back until the next word begins, so
/// "brain" and "storm" never show up as two words.
public struct WordAssembler: Sendable {
    private var text = ""
    private var start = 0.0
    private var end = 0.0

    public init() {}

    /// The word still being put together, for showing as "not final yet".
    public var unfinished: String { text.trimmingCharacters(in: .whitespaces) }

    /// Takes the next pieces and returns the words they completed.
    public mutating func add(_ pieces: [HeardPiece]) -> [HeardWord] {
        var words: [HeardWord] = []
        for piece in pieces {
            if piece.text.isEmpty || piece.text == "<blank>" || piece.text == "<pad>" { continue }
            let beginsWord = piece.text.hasPrefix(" ") || piece.text.hasPrefix("\u{2581}")
            if beginsWord || text.isEmpty {
                if let word = take() { words.append(word) }
                start = piece.start
            }
            text += piece.text.replacingOccurrences(of: "\u{2581}", with: " ")
            end = max(piece.end, piece.start)
        }
        return words
    }

    /// Call when listening stops: returns the last word, if there is one.
    public mutating func finish() -> [HeardWord] {
        take().map { [$0] } ?? []
    }

    private mutating func take() -> HeardWord? {
        let word = unfinished
        text = ""
        guard !word.isEmpty else { return nil }
        return HeardWord(text: word, start: start, end: max(end, start))
    }
}
