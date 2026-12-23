// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BeepkyLocations",
    platforms: [.iOS(.v17)],
    products: [.library(name: "BeepkyLocations", type: .static, targets: ["BeepkyLocations"])],
    dependencies: [.package(name: "Tauri", path: Context.environment["DEP_TAURI_IOS_LIBRARY_PATH"]!)],
    targets: [.target(name: "BeepkyLocations", dependencies: ["Tauri"], path: "Sources")]
)
