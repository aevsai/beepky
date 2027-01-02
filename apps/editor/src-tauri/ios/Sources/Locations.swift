import CryptoKit
import Foundation
import SwiftUI
import Tauri
import UIKit
import UniformTypeIdentifiers
import WebKit

private let storeKey = "beepky.folderBookmarks.v1"
let maxBytes = 512 * 1024
let maxImageBytes = 10 * 1024 * 1024

struct LocationError: LocalizedError {
    var errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

struct Location: Codable {
    var id = UUID().uuidString
    let name: String
    var bookmark: Data?
    var branch: String?
    var account: String?

    var singleFile: Bool { id.hasPrefix("file:") }

    func resolve(stale: inout Bool) throws -> URL {
        guard let bookmark else { throw LocationError("Not a Files location.") }
        return try URL(
            resolvingBookmarkData: bookmark, options: .withoutUI, relativeTo: nil, bookmarkDataIsStale: &stale)
    }
}

struct Request: Decodable {
    enum Action: String, Decodable {
        case locations, open, add, icloud, github, remove, list, images, title, read, save, match, image, create, version, history,
            snapshot, share, pdf, head, tree, changes, blame, publish, merge, icon, attach, previewAttachment
    }
    let action: Action
    var kind: String?
    var remaining: Int?
    let id: String?
    let path: [String]?
    let version: String?
    let content: String?
    let message: String?
    let latestOnly: Bool?
    var openFiles: [String]?
    var documents: [GitHub.Document]?
    var pull: Int?
    var base: String?

    var listing: Bool { action == .list || action == .images }
    var prefixBytes: Int {
        if action == .title, path?.last?.lowercased().hasSuffix(".canvas") == true { return maxBytes }
        return action == .icon ? 32 * 1024 : 4096
    }

    func includes(_ name: String) -> Bool {
        if action == .images {
            return ["png", "jpg", "jpeg", "webp"].contains((name as NSString).pathExtension.lowercased())
        }
        return isDocument(name)
    }

    func validatedPath() throws -> [String] {
        if [.history, .head, .tree, .changes, .publish, .merge].contains(action), path == [] { return [] }
        guard let path, path.count <= 100,
            path.allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") && !$0.contains("/") && !$0.contains("\0") }),
            listing || !path.isEmpty
        else { throw LocationError("Invalid document or folder.") }
        if action == .image {
            let ext = ((path.last ?? "") as NSString).pathExtension.lowercased()
            guard ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "mp4", "mov", "m4v", "webm"].contains(ext) else {
                throw LocationError("Unsupported media type.")
            }
        } else if !listing && !(path.last.map(isDocument) ?? false) {
            throw LocationError("Choose a Markdown, MDX, CSV or Canvas file.")
        }
        if action == .save || action == .create {
            guard let content, content.utf8.count <= maxBytes, !content.contains("\0"),
                action == .create || version?.isEmpty == false
            else { throw LocationError("Only text up to 512 KB can be saved.") }
        }
        return path
    }
}

private let documentExtensions = ["md", "markdown", "mdx", "csv", "canvas"]
func isDocument(_ name: String) -> Bool {
    documentExtensions.contains((name as NSString).pathExtension.lowercased())
}

private struct OpenedDocuments: Encodable {
    struct File: Encodable {
        let name: String
        let content: String
        var id: String?
        var version: String?
    }
    var files: [File] = []
    var errors: [String] = []
}

struct Entry: Encodable {
    let name: String
    var directory = false
    var modified: Double?
    var id: String?
    var branch: String?
    var account: String?
}

struct Reply: Encodable {
    var entries: [Entry]?
    var content: String?
    var version: String?
    var added: String?
    var history: [GitHub.Version]?
    var truncated: Bool?
    var changes: [GitHub.Patch]?
    var ranges: [GitHub.Attribution]?
    var versions: [String: String]?
}

private func revision(_ data: Data) -> String {
    Data(SHA256.hash(data: data)).base64EncodedString()
}

// Check each component, not just the leaf: a symlink can point outside the grant.
private func checkedURL(_ root: URL, _ components: [String], directory: Bool) throws -> URL {
    var url = root
    for (index, name) in components.enumerated() {
        url.appendPathComponent(name)
        let folder = directory || index < components.count - 1
        let type = try FileManager.default.attributesOfItem(atPath: url.path)[.type] as? FileAttributeType
        guard type == (folder ? .typeDirectory : .typeRegular),
            try url.resourceValues(forKeys: [.isPackageKey]).isPackage != true
        else {
            throw LocationError("This item moved or is not a regular file or folder.")
        }
    }
    return url
}

// A document bookmark never authorizes a sibling, a directory listing or a create.
func accessDocument(_ url: URL, request: Request) throws -> Reply {
    let path = try request.validatedPath()
    guard [.read, .version, .save].contains(request.action), path == [url.lastPathComponent] else {
        throw LocationError("Reopen this document in Files.")
    }
    return try accessFolder(url.deletingLastPathComponent(), path: [url.lastPathComponent], request: request)
}

private func accessFolder(_ root: URL, path: [String], request: Request) throws -> Reply {
    let listing = request.listing
    let creating = request.action == .create
    func checkedTarget() throws -> URL {
        if creating, let name = path.last {
            return try checkedURL(root, Array(path.dropLast()), directory: true).appending(component: name)
        }
        return try checkedURL(root, path, directory: listing)
    }
    let target = try checkedTarget()
    let coordinator = NSFileCoordinator()
    var error: NSError?
    var result: Result<Reply, Error>?
    let access: (URL) -> Void = { url in
        result = Result {
            let checked = try checkedTarget()
            guard checked.standardizedFileURL.path == url.standardizedFileURL.path else {
                throw LocationError("This item moved. Refresh the folder.")
            }
            if creating, let content = request.content {
                let data = Data(content.utf8)
                // Never replace an existing file, even if it appeared while the picker was open.
                do {
                    try data.write(to: url, options: .withoutOverwriting)
                } catch CocoaError.fileWriteFileExists {
                    throw LocationError("This file already exists. Choose a new name.")
                }
                return Reply(version: revision(data))
            }
            if listing {
                let keys: Set<URLResourceKey> = [
                    .isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .isPackageKey, .contentModificationDateKey,
                ]
                let children = try FileManager.default.contentsOfDirectory(
                    at: url,
                    includingPropertiesForKeys: Array(keys), options: [.skipsHiddenFiles])
                let entries = try children.compactMap { child -> Entry? in
                    let values = try child.resourceValues(forKeys: keys)
                    guard values.isSymbolicLink != true, values.isPackage != true else { return nil }
                    let name = child.lastPathComponent
                    if values.isDirectory == true { return Entry(name: name, directory: true) }
                    guard values.isRegularFile == true, request.includes(name) else { return nil }
                    return Entry(name: name, modified: values.contentModificationDate.map { $0.timeIntervalSince1970 * 1000 })
                }
                return Reply(entries: entries)
            }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let size = try handle.seekToEnd()
            try handle.seek(toOffset: 0)
            if request.action == .image {
                guard size <= maxImageBytes else { throw LocationError("Media exceeds 10 MiB.") }
                let data = try handle.read(upToCount: maxImageBytes + 1) ?? Data()
                guard data.count == size else { throw LocationError("Media unavailable.") }
                return Reply(content: data.base64EncodedString())
            }
            guard size <= maxBytes else { throw LocationError("This file exceeds 512 KB.") }
            if request.action == .title || request.action == .icon {
                let prefix = try handle.read(upToCount: request.prefixBytes) ?? Data()
                // Most pages have no custom icon. Don't send their text across the bridge.
                if request.action == .icon, prefix.range(of: Data("beepky-icon:".utf8)) == nil {
                    return Reply(content: "")
                }
                return Reply(content: String(decoding: prefix, as: UTF8.self))
            }
            let data = try handle.read(upToCount: maxBytes + 1) ?? Data()
            guard data.count == size, let text = String(data: data, encoding: .utf8), !text.contains("\0") else {
                throw LocationError("Choose a UTF-8 text document up to 512 KB.")
            }
            if request.action == .version { return Reply(version: revision(data)) }
            if request.action == .save, let content = request.content {
                guard request.version == revision(data) else {
                    throw LocationError("The original changed. Save a copy, then close and reopen the file.")
                }
                let updated = Data(content.utf8)
                try updated.write(to: url, options: .atomic)
                return Reply(version: revision(updated))
            }
            return Reply(content: text, version: revision(data))
        }
    }
    if request.action == .save || creating {
        coordinator.coordinate(writingItemAt: target, options: [], error: &error, byAccessor: access)
    } else {
        coordinator.coordinate(readingItemAt: target, options: .withoutChanges, error: &error, byAccessor: access)
    }
    if let error { throw error }
    guard let result else { throw LocationError("The provider did not return this item.") }
    return try result.get()
}

// Use WebKit's paginated print layout, not a single viewport screenshot.
private final class DocumentPDF: UIPrintPageRenderer {
    override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 612, height: 792) }
    // WebKit does not repeat the document's vertical padding at page breaks.
    override var printableRect: CGRect { paperRect.insetBy(dx: 18, dy: 18) }

    func write(_ webview: WKWebView, to file: URL) throws {
        addPrintFormatter(webview.viewPrintFormatter(), startingAtPageAt: 0)
        let pages = numberOfPages
        guard pages > 0 else { throw LocationError("This document has no pages to export.") }
        try UIGraphicsPDFRenderer(bounds: paperRect).writePDF(to: file) { context in
            prepare(forDrawingPages: NSRange(location: 0, length: pages))
            for page in 0..<pages {
                context.beginPage()
                drawPage(at: page, in: paperRect)
            }
        }
    }
}

final class Locations: Plugin, UIDocumentPickerDelegate {
    private weak var webview: WKWebView?
    override func load(webview: WKWebView) {
        self.webview = webview
        DispatchQueue.main.async {
            let controller = webview.configuration.userContentController
            controller.addScriptMessageHandler(KeyboardTools(), contentWorld: .page, name: "beepkyKeyboard")
            if #available(iOS 26.0, *) {
                controller.addScriptMessageHandler(GlassButtons(), contentWorld: .page, name: "beepkyGlass")
            }
        }
    }

    @MainActor private lazy var attachments = AttachmentPicker()
    private var pickerCall: Invoke?
    // An OS handoff can reach the queue before the editor restores its session.
    private var openedFiles = Set<String>()
    private let queue = DispatchQueue(label: "app.beepky.locations", qos: .userInitiated)
    private let previews = DispatchQueue(label: "app.beepky.previews", qos: .utility)

    private func saved() throws -> [Location] {
        guard let data = UserDefaults.standard.data(forKey: storeKey) else { return [] }
        return try PropertyListDecoder().decode([Location].self, from: data)
    }

    private func store(_ roots: [Location], added: String? = nil) throws -> Reply {
        UserDefaults.standard.set(try PropertyListEncoder().encode(roots), forKey: storeKey)
        return listing(roots, added: added)
    }

    private func listing(_ roots: [Location], added: String? = nil) -> Reply {
        Reply(
            entries: roots.filter { !$0.singleFile }.map {
                Entry(name: $0.name, directory: true, id: $0.id, branch: $0.branch, account: $0.account)
            }, added: added)
    }

    private func addRepository(_ root: Location, credential: GitHubOAuth.Credential, call: Invoke) {
        queue.async {
            do {
                let roots = try self.saved()
                guard
                    !roots.contains(where: {
                        $0.branch == root.branch && $0.name.caseInsensitiveCompare(root.name) == .orderedSame
                    })
                else {
                    throw LocationError("This branch is already connected. Disconnect it first to change access.")
                }
                if root.account != nil { try GitHub.remember(credential, id: root.id) }
                do { call.resolve(try self.store(roots + [root], added: root.id)) } catch {
                    if root.account != nil { try GitHub.forget(root.id) }
                    throw error
                }
            } catch { call.reject(error.localizedDescription) }
        }
    }

    @objc func review(_ call: Invoke) throws {
        let operation = try call.parseArgs(GitHub.Review.self)
        queue.async {
            do {
                guard let root = try self.saved().first(where: { $0.id == operation.id && $0.branch != nil })
                else {
                    throw LocationError("Reconnect this GitHub branch.")
                }
                Task {
                    do { call.resolve(try await GitHub.review(root, operation)) } catch {
                        call.reject(error.localizedDescription)
                    }
                }
            } catch { call.reject(error.localizedDescription) }
        }
    }

    @objc func incoming(_ call: Invoke) throws {
        struct Batch: Decodable { let paths: [String] }
        let paths = try call.parseArgs(Batch.self).paths
        openDocuments(paths.map { URL(fileURLWithPath: $0) }, incoming: true, call: call)
    }

    private func openDocuments(_ urls: [URL], incoming: Bool, call: Invoke) {
        queue.async {
            var batch = OpenedDocuments()
            if urls.count > 32 { batch.errors.append("Open up to 32 files at a time.") }
            for url in urls.prefix(32) {
                let name = url.lastPathComponent
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                do {
                    // A share sent to Documents/Inbox is already a disposable copy.
                    let inbox = incoming && url.deletingLastPathComponent().resolvingSymlinksInPath().path
                        == URL.documentsDirectory.appending(component: "Inbox").resolvingSymlinksInPath().path
                    guard url.isFileURL, scoped || inbox else {
                        throw LocationError("Choose the original with Open file in Beepky.")
                    }
                    let request = Request(
                        action: .read, id: nil, path: [name], version: nil, content: nil, message: nil, latestOnly: nil)
                    let result = try accessDocument(url, request: request)
                    guard let text = result.content, let version = result.version else {
                        throw LocationError("The provider did not return this document.")
                    }
                    if inbox {
                        batch.files.append(.init(name: name, content: text))
                        try? FileManager.default.removeItem(at: url)
                        continue
                    }
                    var roots = try self.saved()
                    let index = roots.firstIndex { root in
                        var stale = false
                        return root.singleFile && (try? root.resolve(stale: &stale))?.standardizedFileURL.path
                            == url.standardizedFileURL.path
                    }
                    let id = index.map { roots.remove(at: $0).id } ?? "file:" + UUID().uuidString
                    roots.append(Location(id: id, name: name, bookmark: try url.bookmarkData(options: .minimalBookmark)))
                    _ = try self.store(roots)
                    self.openedFiles.insert(id)
                    batch.files.append(.init(name: name, content: text, id: id, version: version))
                } catch { batch.errors.append("\(name): \(error.localizedDescription)") }
            }
            call.resolve(batch)
        }
    }

    @objc func location(_ call: Invoke) throws {
        let request = try call.parseArgs(Request.self)
        if request.action == .attach || request.action == .previewAttachment {
            DispatchQueue.main.async {
                guard let controller = self.manager.viewController, controller.presentedViewController == nil,
                    self.pickerCall == nil
                else { return call.reject("Close the current dialog first.") }
                self.attachments.present(request, from: controller, call: call)
            }
            return
        }
        if request.action == .share || request.action == .pdf {
            let path = try request.validatedPath()
            guard path.count == 1, request.action == .pdf || request.content?.contains("\0") == false else {
                return call.reject("Choose a text document to share.")
            }
            DispatchQueue.main.async {
                guard let controller = self.manager.viewController, controller.presentedViewController == nil,
                    self.pickerCall == nil
                else { return call.reject("Close the current dialog first.") }
                let folder = FileManager.default.temporaryDirectory.appending(component: UUID().uuidString)
                do {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
                    var file = folder.appending(component: path[0])
                    if request.action == .pdf {
                        guard let webview = self.webview else { throw LocationError("The editor is unavailable.") }
                        file = file.deletingPathExtension().appendingPathExtension("pdf")
                        try DocumentPDF().write(webview, to: file)
                    } else if let content = request.content {
                        try Data(content.utf8).write(to: file, options: .withoutOverwriting)
                    }
                    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                    if let popover = sheet.popoverPresentationController {
                        popover.sourceView = controller.view
                        let bounds = controller.view.safeAreaLayoutGuide.layoutFrame
                        popover.sourceRect = CGRect(x: bounds.maxX - 44, y: bounds.minY, width: 44, height: 44)
                    }
                    sheet.completionWithItemsHandler = { _, _, _, error in
                        try? FileManager.default.removeItem(at: folder)
                        if let error { call.reject(error.localizedDescription) } else { call.resolve() }
                    }
                    controller.present(sheet, animated: true)
                } catch {
                    try? FileManager.default.removeItem(at: folder)
                    call.reject(error.localizedDescription)
                }
            }
            return
        }
        if [.open, .add, .icloud, .github].contains(request.action) {
            DispatchQueue.main.async {
                guard let controller = self.manager.viewController, controller.presentedViewController == nil,
                    self.pickerCall == nil
                else { return call.reject("Close the current dialog first.") }
                self.pickerCall = call
                if request.action == .github {
                    let picker = UIHostingController(
                        rootView: GitHubPicker { [weak controller] root, credential in
                            guard self.pickerCall === call else { return }
                            self.pickerCall = nil
                            controller?.dismiss(animated: true) {
                                guard let root else { return call.resolve(Reply()) }
                                self.addRepository(root, credential: credential, call: call)
                            }
                        })
                    picker.isModalInPresentation = true
                    controller.present(picker, animated: true)
                    return
                }
                let files = request.action == .open
                let types = files ? documentExtensions.compactMap { UTType(filenameExtension: $0) } : [.folder]
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
                picker.allowsMultipleSelection = files
                picker.delegate = self
                controller.present(picker, animated: true)
            }
            return
        }
        // A provider can block on any visible row. Keep navigation and saves out of that queue.
        let preview = request.action == .icon || request.action == .title
        let work = preview ? previews : queue
        work.async {
            do {
                var roots = try self.saved()
                if request.action == .locations {
                    // A terminated session may have left grants behind for recovered (now unlinked) drafts.
                    if let open = request.openFiles {
                        let keep = self.openedFiles.union(open)
                        let kept = roots.filter { !$0.singleFile || keep.contains($0.id) }
                        if kept.count != roots.count { return call.resolve(try self.store(kept)) }
                    }
                    return call.resolve(self.listing(roots))
                }
                guard let index = roots.firstIndex(where: { $0.id == request.id }) else {
                    throw LocationError("Add this location again.")
                }
                if request.action == .remove {
                    let removed = roots.remove(at: index)
                    self.openedFiles.remove(removed.id)
                    if removed.account != nil { try GitHub.forget(removed.id) }
                    return call.resolve(try self.store(roots))
                }
                let root = roots[index]
                if root.branch != nil {
                    let path = try request.validatedPath()
                    guard [.list, .images, .read, .title, .image, .save, .history, .snapshot, .match, .icon,
                           .head, .tree, .changes, .blame, .publish, .merge].contains(request.action)
                    else {
                        throw LocationError("This operation requires a Files location.")
                    }
                    Task {
                        do { call.resolve(try await GitHub.access(root, path: path, request: request)) } catch {
                            call.reject(error.localizedDescription)
                        }
                    }
                    return
                }
                guard ![.history, .snapshot, .head, .tree, .changes, .blame, .publish, .merge].contains(request.action) else {
                    throw LocationError("Select a GitHub file.")
                }
                var stale = false
                guard let url = try? roots[index].resolve(stale: &stale), url.isFileURL,
                    url.startAccessingSecurityScopedResource()
                else {
                    if root.singleFile { throw LocationError("File access was lost. Reopen the file in Files.") }
                    throw LocationError("Folder access was lost. Remove the location and add it again in Files.")
                }
                defer { url.stopAccessingSecurityScopedResource() }
                // Only the foreground queue may update the saved locations.
                if stale && !preview {
                    roots[index].bookmark = try url.bookmarkData(options: .minimalBookmark)
                    _ = try self.store(roots)
                }
                if root.singleFile { return call.resolve(try accessDocument(url, request: request)) }
                call.resolve(try accessFolder(url, path: request.validatedPath(), request: request))
            } catch { call.reject(error.localizedDescription) }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if controller.allowsMultipleSelection { pickerCall?.resolve(OpenedDocuments()) }
        else { pickerCall?.resolve(Reply()) }
        pickerCall = nil
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickerCall else { return }
        pickerCall = nil
        if controller.allowsMultipleSelection { return openDocuments(urls, incoming: false, call: call) }
        guard let url = urls.first, url.isFileURL, url.startAccessingSecurityScopedResource() else {
            return call.reject("This provider doesn't allow folder access. Use Open file instead.")
        }
        queue.async {
            defer { url.stopAccessingSecurityScopedResource() }
            do {
                guard try url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true else {
                    throw LocationError("Choose a folder in Files.")
                }
                if try call.parseArgs(Request.self).action == .icloud,
                    url.lastPathComponent != "Beepky" || !FileManager.default.isUbiquitousItem(at: url)
                {
                    throw LocationError("Choose the Beepky folder in iCloud Drive.")
                }
                var roots = try self.saved()
                var location = Location(
                    name: url.lastPathComponent, bookmark: try url.bookmarkData(options: .minimalBookmark))
                if let index = roots.firstIndex(where: { root in
                    var stale = false
                    return !root.singleFile && (try? root.resolve(stale: &stale))?.standardizedFileURL.path
                        == url.standardizedFileURL.path
                }) {
                    location.id = roots.remove(at: index).id
                }
                roots.append(location)
                call.resolve(try self.store(roots, added: location.id))
            } catch { call.reject(error.localizedDescription) }
        }
    }
}

@_cdecl("init_beepky_locations")
func initLocations() -> Plugin { Locations() }
