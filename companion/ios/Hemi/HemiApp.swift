import SwiftUI

/// Hemi for iPhone, first version: it listens and shows who said what.
@main
struct HemiApp: App {
    var body: some Scene {
        WindowGroup {
            ListenScreen()
                .preferredColorScheme(.dark)
        }
    }
}

/// Hemi's face: a black circle with a white edge and two white, pill-shaped
/// eyes. Same proportions as the logo in `companion/docs/hemi.svg`.
struct HemiFace: View {
    var size: CGFloat = 96

    var body: some View {
        ZStack {
            Circle().fill(.black)
            Circle().strokeBorder(.white, lineWidth: max(size / 64, 1))
            HStack(spacing: size * 6 / 64) {
                Capsule().fill(.white).frame(width: size * 6 / 64, height: size * 14 / 64)
                Capsule().fill(.white).frame(width: size * 6 / 64, height: size * 14 / 64)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
