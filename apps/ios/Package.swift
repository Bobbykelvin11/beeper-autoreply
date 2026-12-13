// swift-tools-version:5.9
// Lets CI (and Linux) run the core unit tests with "swift test".
// The iOS app is built by XcodeGen + xcodebuild, which compiles Shared/Core straight into the app.
import PackageDescription

let package = Package(
    name: "SocialBotCore",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [.library(name: "SocialBotCore", targets: ["SocialBotCore"])],
    targets: [
        .target(name: "SocialBotCore", path: "Shared/Core"),
        .testTarget(name: "SocialBotCoreTests", dependencies: ["SocialBotCore"], path: "Tests/SocialBotCoreTests"),
    ]
)
