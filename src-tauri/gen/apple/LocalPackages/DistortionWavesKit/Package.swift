// swift-tools-version: 5.9
import PackageDescription

// A pinned copy of DistortionWavesKit (Distortion waves, libraries.dev/waves),
// MIT, by Jakub Antalik. Source: github.com/Jakubantalik/Libraries.dev,
// packages/distortion-waves/ports/ios/DistortionWavesKit at commit
// 387b049ca8fe97b5d72999b5bf61a19ab1ccff81. The sources are unchanged; this
// manifest drops the test target, whose files are not copied here.
//
// momo builds it through Xcode (src-tauri/gen/apple/project.yml), which
// compiles the .metal shaders into the bundle's default.metallib.

let package = Package(
    name: "DistortionWavesKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "DistortionWavesKit", targets: ["DistortionWavesKit"]),
    ],
    targets: [
        .target(
            name: "DistortionWavesKit",
            resources: [.process("DistortionWaveShaders.metal")]
        ),
    ]
)
