import AppIntents

/// Lets the iPhone's Action button start Hemi. iOS lists this under Settings,
/// Action Button, Shortcut, and in the Shortcuts app, once Hemi is installed.
///
/// It opens Hemi and presses the page's own microphone button, so a press
/// starts listening exactly as a tap does, and a second press stops it. Hemi
/// comes to the front first because iOS only lets an app open the microphone
/// from behind the lock screen while it shows a Live Activity, which this app
/// does not have. On a locked iPhone, iOS asks to unlock it.
struct ListenIntent: AppIntent {
    static let title: LocalizedStringResource = "Listen with Hemi"
    static let description = IntentDescription("Opens Hemi and starts listening. Run it again to stop.")

    /// Hemi comes to the front before `perform` runs.
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground }

    @MainActor
    func perform() async throws -> some IntentResult {
        ListenModel.shared.pressMicrophone()
        return .result()
    }
}

/// The older way to say the same, for iOS 18.
@available(*, deprecated)
extension ListenIntent {
    static var openAppWhenRun: Bool { true }
}

struct HemiShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ListenIntent(),
            phrases: ["Listen with \(.applicationName)", "Start \(.applicationName)"],
            shortTitle: "Listen",
            systemImageName: "mic.fill"
        )
    }
}
