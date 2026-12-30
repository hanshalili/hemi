import Foundation

/// Who was talking when, as the speaker model reports it.
///
/// The model gives one row every 10 ms. A row holds one number per voice, from
/// 0 (silent) to 1 (talking). Voice 0 is the first voice it heard, voice 1 the
/// second, and so on. A voice here is only a label inside one session: it says
/// "the same voice as before", never who the person is.
public struct SpeakerTimeline: Sendable {
    public let voiceCount: Int
    public let rowSeconds: Double

    private var rows: [Float] = []
    /// Rows forgotten from the front, so times still count from the start.
    private var forgottenRows = 0

    public init(voiceCount: Int = 8, rowSeconds: Double = 0.01) {
        precondition(voiceCount > 0 && rowSeconds > 0)
        self.voiceCount = voiceCount
        self.rowSeconds = rowSeconds
    }

    /// How far into the session the speaker model has got.
    public var coveredSeconds: Double {
        Double(forgottenRows + rows.count / voiceCount) * rowSeconds
    }

    /// Adds the model's next rows. A trailing part row is dropped.
    public mutating func append(_ activity: [Float]) {
        let whole = activity.count - activity.count % voiceCount
        rows.append(contentsOf: activity[..<whole])
    }

    /// How much each voice talked between two moments: the average of its
    /// numbers over that stretch. Returns nil when nothing of the stretch is
    /// still known, because it is in the future or already forgotten.
    public func activity(from start: Double, to end: Double) -> [Float]? {
        let total = forgottenRows + rows.count / voiceCount
        let wantedFirst = Int((start / rowSeconds).rounded(.down))
        let wantedLast = max(Int((end / rowSeconds).rounded(.up)), wantedFirst + 1)
        let first = max(wantedFirst, forgottenRows)
        let last = min(wantedLast, total)
        guard first < last else { return nil }
        var sums = [Float](repeating: 0, count: voiceCount)
        for row in first..<last {
            let base = (row - forgottenRows) * voiceCount
            for voice in 0..<voiceCount {
                sums[voice] += rows[base + voice]
            }
        }
        let count = Float(last - first)
        return sums.map { $0 / count }
    }

    /// Drops everything before a moment, so a long session does not keep growing.
    public mutating func forget(before seconds: Double) {
        let target = Int((seconds / rowSeconds).rounded(.down))
        let drop = min(max(target - forgottenRows, 0), rows.count / voiceCount)
        guard drop > 0 else { return }
        rows.removeFirst(drop * voiceCount)
        forgottenRows += drop
    }
}
