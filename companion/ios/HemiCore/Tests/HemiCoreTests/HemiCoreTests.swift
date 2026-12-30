import XCTest

@testable import HemiCore

/// Builds a timeline from a plain description: who talks from when to when.
private func timeline(_ turns: [(voice: Int, from: Double, to: Double, level: Float)], seconds: Double)
    -> SpeakerTimeline
{
    var timeline = SpeakerTimeline()
    let rowCount = Int((seconds / timeline.rowSeconds).rounded())
    var rows = [Float](repeating: 0, count: rowCount * timeline.voiceCount)
    for turn in turns {
        let first = Int((turn.from / timeline.rowSeconds).rounded())
        let last = min(Int((turn.to / timeline.rowSeconds).rounded()), rowCount)
        for row in first..<last {
            rows[row * timeline.voiceCount + turn.voice] = turn.level
        }
    }
    timeline.append(rows)
    return timeline
}

private func word(_ text: String, _ start: Double) -> HeardWord {
    HeardWord(text: text, start: start, end: start + 0.08)
}

final class WordAssemblerTests: XCTestCase {
    func testJoinsPiecesIntoWords() {
        var assembler = WordAssembler()
        let words = assembler.add([
            HeardPiece(text: " Let", start: 1.0, end: 1.08),
            HeardPiece(text: "'s", start: 1.08, end: 1.16),
            HeardPiece(text: " brain", start: 1.4, end: 1.48),
            HeardPiece(text: "storm", start: 1.6, end: 1.68),
            HeardPiece(text: ".", start: 1.7, end: 1.78),
        ])
        XCTAssertEqual(words, [HeardWord(text: "Let's", start: 1.0, end: 1.16)])
        XCTAssertEqual(assembler.unfinished, "brainstorm.")
        XCTAssertEqual(assembler.finish(), [HeardWord(text: "brainstorm.", start: 1.4, end: 1.78)])
        XCTAssertEqual(assembler.finish(), [])
    }

    func testAWordSplitAcrossTwoBatchesStaysOneWord() {
        var assembler = WordAssembler()
        XCTAssertEqual(assembler.add([HeardPiece(text: " brain", start: 2.0, end: 2.08)]), [])
        XCTAssertEqual(assembler.add([HeardPiece(text: "storm", start: 2.2, end: 2.28)]), [])
        let words = assembler.add([HeardPiece(text: " now", start: 2.6, end: 2.68)])
        XCTAssertEqual(words, [HeardWord(text: "brainstorm", start: 2.0, end: 2.28)])
    }

    func testSkipsEmptyAndBlankPieces() {
        var assembler = WordAssembler()
        _ = assembler.add([
            HeardPiece(text: "", start: 0, end: 0),
            HeardPiece(text: "<blank>", start: 0, end: 0),
            HeardPiece(text: "\u{2581}hi", start: 0.5, end: 0.58),
        ])
        XCTAssertEqual(assembler.finish(), [HeardWord(text: "hi", start: 0.5, end: 0.58)])
    }
}

final class SpeakerTimelineTests: XCTestCase {
    func testAveragesEachVoiceOverAStretch() throws {
        let timeline = timeline([(0, 0, 1, 1), (1, 1, 2, 0.8)], seconds: 2)
        XCTAssertEqual(timeline.coveredSeconds, 2, accuracy: 1e-9)
        let first = try XCTUnwrap(timeline.activity(from: 0.2, to: 0.6))
        XCTAssertEqual(first[0], 1, accuracy: 1e-5)
        XCTAssertEqual(first[1], 0, accuracy: 1e-5)
        let across = try XCTUnwrap(timeline.activity(from: 0.5, to: 1.5))
        XCTAssertEqual(across[0], 0.5, accuracy: 0.02)
        XCTAssertEqual(across[1], 0.4, accuracy: 0.02)
    }

    func testTheFutureIsUnknown() {
        let timeline = timeline([(0, 0, 1, 1)], seconds: 1)
        XCTAssertNil(timeline.activity(from: 1.2, to: 1.4))
    }

    func testForgettingKeepsTheClock() throws {
        var timeline = timeline([(0, 0, 5, 1), (1, 5, 10, 1)], seconds: 10)
        timeline.forget(before: 4)
        XCTAssertEqual(timeline.coveredSeconds, 10, accuracy: 1e-9)
        XCTAssertNil(timeline.activity(from: 1, to: 2))
        let late = try XCTUnwrap(timeline.activity(from: 6, to: 7))
        XCTAssertEqual(late[1], 1, accuracy: 1e-5)
        timeline.append([Float](repeating: 0.5, count: 100 * timeline.voiceCount))
        XCTAssertEqual(timeline.coveredSeconds, 11, accuracy: 1e-9)
        timeline.forget(before: 100)
        XCTAssertEqual(timeline.coveredSeconds, 11, accuracy: 1e-9)
    }

    func testAPartRowIsDropped() {
        var timeline = SpeakerTimeline()
        timeline.append([Float](repeating: 1, count: timeline.voiceCount + 3))
        XCTAssertEqual(timeline.coveredSeconds, 0.01, accuracy: 1e-9)
    }
}

final class TranscriptTests: XCTestCase {
    func testTwoVoicesBecomeTwoLines() {
        let timeline = timeline([(0, 0, 2, 0.9), (1, 2, 4, 0.9)], seconds: 4)
        var transcript = Transcript()
        transcript.hear([word("We", 0.5), word("need", 0.9), word("a", 1.2), word("map.", 1.5)])
        transcript.hear([word("And", 2.5), word("a", 2.8), word("timer.", 3.1)])
        transcript.settle(with: timeline)
        XCTAssertEqual(transcript.lines.map(\.voice), [.person(1), .person(2)])
        XCTAssertEqual(transcript.lines.map(\.text), ["We need a map.", "And a timer."])
        XCTAssertEqual(transcript.waiting, [])
        XCTAssertEqual(transcript.text(names: [2: "Maya"]), "Person 1: We need a map.\nMaya: And a timer.")
        XCTAssertEqual(transcript.voices.map(\.words), [4, 3])
    }

    func testWordsWaitUntilTheSpeakerModelCatchesUp() {
        var transcript = Transcript()
        transcript.hear([word("Hello", 0.5), word("there", 2.5)])
        transcript.settle(with: timeline([(0, 0, 1, 0.9)], seconds: 1))
        XCTAssertEqual(transcript.lines.map(\.text), ["Hello"])
        XCTAssertEqual(transcript.waitingText, "there")
        transcript.settle(with: timeline([(0, 0, 3, 0.9)], seconds: 3))
        XCTAssertEqual(transcript.lines.map(\.text), ["Hello there"])
        XCTAssertEqual(transcript.waitingText, "")
    }

    func testAnUnclearVoiceIsSomeoneNotAGuess() {
        let timeline = timeline([(0, 0, 4, 0.2)], seconds: 4)
        var transcript = Transcript()
        transcript.hear([word("Mumble", 2.0)])
        transcript.settle(with: timeline)
        XCTAssertEqual(transcript.lines.map(\.voice), [.someone])
        XCTAssertEqual(Transcript.name(of: .someone), "Someone")
    }

    func testAWordMarkedJustAfterItsSpeakerStoppedStaysWithThem() {
        let timeline = timeline([(0, 0, 1.0, 0.9)], seconds: 4)
        var transcript = Transcript()
        transcript.hear([word("Right", 0.6), word("okay.", 1.5)])
        transcript.settle(with: timeline)
        XCTAssertEqual(transcript.lines.count, 1)
        XCTAssertEqual(transcript.lines[0].voice, .person(1))
        XCTAssertEqual(transcript.lines[0].text, "Right okay.")
    }

    func testALongPauseStartsANewLine() {
        let timeline = timeline([(0, 0, 10, 0.9)], seconds: 10)
        var transcript = Transcript()
        transcript.hear([word("First.", 1), word("Second.", 6)])
        transcript.settle(with: timeline)
        XCTAssertEqual(transcript.lines.map(\.text), ["First.", "Second."])
        XCTAssertEqual(Set(transcript.lines.map(\.id)).count, 2)
    }

    func testAnUnsureStrayWordGoesBackToTheVoiceAroundIt() {
        // Voice 2 flickers weakly for one word in the middle of voice 1 talking.
        let timeline = timeline(
            [(0, 0, 1.0, 0.9), (1, 1.0, 1.4, 0.45), (0, 1.4, 3, 0.9)], seconds: 3)
        var transcript = Transcript()
        transcript.hear([word("so", 0.5), word("the", 1.25), word("plan", 1.8), word("works", 2.1)])
        transcript.settle(with: timeline)
        XCTAssertEqual(transcript.lines.map(\.voice), [.person(1)])
        XCTAssertEqual(transcript.lines[0].text, "so the plan works")
        XCTAssertEqual(transcript.lines[0].wordCount, 4)
    }

    func testAClearShortAnswerKeepsItsOwnLine() {
        // Voice 2 clearly says one word between voice 1's sentences.
        let timeline = timeline(
            [(0, 0, 1.0, 0.9), (1, 1.0, 1.4, 0.95), (0, 1.4, 3, 0.9)], seconds: 3)
        var transcript = Transcript()
        transcript.hear([word("right?", 0.5), word("Yeah.", 1.25), word("Good.", 1.8)])
        transcript.settle(with: timeline)
        XCTAssertEqual(transcript.lines.map(\.voice), [.person(1), .person(2), .person(1)])
    }

    func testStoppingPlacesEveryWord() {
        var transcript = Transcript()
        transcript.hear([word("Last", 0.5), word("words", 5.0)])
        transcript.settle(with: timeline([(0, 0, 1, 0.9)], seconds: 1), final: true)
        XCTAssertEqual(transcript.waiting, [])
        XCTAssertEqual(transcript.lines.map(\.voice), [.person(1), .someone])
    }

    func testTimelineIsKeptForWaitingWords() {
        var transcript = Transcript()
        transcript.hear([word("Hi", 30)])
        XCTAssertLessThan(transcript.timelineNeededFrom, 30 - 0.24)
        transcript.settle(with: timeline([(0, 0, 40, 0.9)], seconds: 40))
        XCTAssertLessThan(transcript.timelineNeededFrom, 30.08)
        XCTAssertGreaterThan(transcript.timelineNeededFrom, 20)
    }
}

final class TurnWriterTests: XCTestCase {
    private func line(_ id: Int, _ person: Int, _ text: String, sure: Bool = true) -> Line {
        Line(
            id: id, voice: person == 0 ? .someone : .person(person), text: text, start: Double(id),
            end: Double(id) + 1, wordCount: text.split(separator: " ").count, sure: sure)
    }

    func testALineIsHandedOutOnceTheNextOneStarts() {
        var writer = TurnWriter()
        XCTAssertEqual(writer.take(from: [line(0, 1, "hello there")]), [])
        XCTAssertEqual(writer.waiting(in: [line(0, 1, "hello there")]), "hello there")
        let lines = [line(0, 1, "hello there friend"), line(1, 2, "hi")]
        let turns = writer.take(from: lines)
        XCTAssertEqual(turns.map(\.text), ["hello there friend"])
        XCTAssertEqual(turns[0].voice, .person(1))
        XCTAssertEqual(writer.take(from: lines), [])
        XCTAssertEqual(writer.waiting(in: lines), "hi")
    }

    func testTheEndHandsOutEverythingOnce() {
        var writer = TurnWriter()
        let lines = [line(0, 1, "one two"), line(1, 2, "three")]
        XCTAssertEqual(writer.take(from: lines, final: true).map(\.text), ["one two", "three"])
        XCTAssertEqual(writer.take(from: lines, final: true), [])
        XCTAssertEqual(writer.waiting(in: lines), "")
    }

    func testAStrayWordWaitsUntilItIsSafe() {
        var writer = TurnWriter()
        let first = [line(0, 1, "so I was"), line(1, 0, "uh", sure: false), line(2, 1, "saying")]
        // "uh" may still go back to Person 1, and then the lines become one.
        XCTAssertEqual(writer.take(from: first).map(\.text), ["so I was"])
        let kept = first + [line(3, 2, "right")]
        XCTAssertEqual(writer.take(from: kept).map(\.text), ["uh", "saying"])
    }

    func testALongStretchComesOutSentenceBySentence() {
        var writer = TurnWriter()
        let story = "We went to the lake on Sunday. It rained the whole time and nobody minded at all because"
        let turns = writer.take(from: [line(0, 1, story)])
        XCTAssertEqual(turns.map(\.text), ["We went to the lake on Sunday."])
        let more = story + " we had soup. Then"
        XCTAssertEqual(
            writer.take(from: [line(0, 1, more), line(1, 2, "nice")]).map(\.text),
            ["It rained the whole time and nobody minded at all because we had soup. Then"])
    }

    func testALineThatGrewAfterAMergeOnlyGivesTheNewWords() {
        var writer = TurnWriter()
        _ = writer.take(from: [line(0, 1, "so I was"), line(1, 2, "ok")])
        // Line 0 came back longer, as the transcript does when it joins lines.
        let turns = writer.take(from: [line(0, 1, "so I was uh saying"), line(5, 2, "yes")], final: true)
        XCTAssertEqual(turns.map(\.text), ["uh saying", "yes"])
    }
}

