// swift-tools-version: 5.9
import PackageDescription

// The part of the iPhone app that decides who said what. It uses no Apple-only
// code, so its tests run anywhere Swift does: `swift test` in this folder.
let package = Package(
    name: "HemiCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "HemiCore", targets: ["HemiCore"])
    ],
    targets: [
        .target(name: "HemiCore"),
        .testTarget(name: "HemiCoreTests", dependencies: ["HemiCore"]),
    ]
)
