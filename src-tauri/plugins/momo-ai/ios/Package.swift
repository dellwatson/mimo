// swift-tools-version:5.9

import PackageDescription

// The iOS side of the momo-ai Tauri plugin: src-tauri/plugins/momo-ai
//
// Firebase is pinned below 13.0.0 on purpose. Firebase 13 removed the hybrid types this
// plugin uses (HybridModel, SystemLanguageModel, GenerativeModelSession). Its replacement,
// GeminiLanguageModel, needs Xcode 27 and iOS 27. momo builds with Xcode 26 and tests on iOS 26,
// so the 12.x line (12.13.0 added hybrid inference) is the one that works. Move to 13 together
// with the move to Xcode 27, and rewrite Sources/MomoAiPlugin.swift for GeminiLanguageModel then.

let package = Package(
  name: "tauri-plugin-momo-ai",
  platforms: [
    .macOS(.v10_15),
    .iOS(.v15),
  ],
  products: [
    .library(
      name: "tauri-plugin-momo-ai",
      type: .static,
      targets: ["tauri-plugin-momo-ai"]
    )
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(url: "https://github.com/firebase/firebase-ios-sdk.git", "12.13.0"..<"13.0.0"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-momo-ai",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "FirebaseCore", package: "firebase-ios-sdk"),
        .product(name: "FirebaseAppCheck", package: "firebase-ios-sdk"),
        .product(name: "FirebaseAILogic", package: "firebase-ios-sdk"),
      ],
      path: "Sources"
    )
  ]
)
