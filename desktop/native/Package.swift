// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "dokod-mac",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "dokod-access", path: "Sources/dokod-access"),
    ]
)
