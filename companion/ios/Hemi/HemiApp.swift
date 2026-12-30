import SwiftUI

/// Hemi for iPhone: the web app's screens, with this iPhone's own models as
/// its ears.
@main
struct HemiApp: App {
    @State private var model = ListenModel()

    var body: some Scene {
        WindowGroup {
            ZStack {
                Color.black.ignoresSafeArea()
                WebScreen(model: model)
            }
            .preferredColorScheme(.dark)
            .task { model.warmUp() }
        }
    }
}
