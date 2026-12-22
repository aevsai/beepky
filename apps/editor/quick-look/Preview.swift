import JavaScriptCore
import QuickLookUI
import UniformTypeIdentifiers

@objc(MarkdownPreview)
final class MarkdownPreview: QLPreviewProvider, QLPreviewingController {
    func providePreview(for request: QLFilePreviewRequest) async throws -> QLPreviewReply {
        let file = request.fileURL
        return QLPreviewReply(dataOfContentType: .html, contentSize: CGSize(width: 720, height: 900)) { reply in
            reply.stringEncoding = .utf8
            return try Self.render(file)
        }
    }

    static func render(_ url: URL) throws -> Data {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let limit = 512 * 1024
        let data = try file.read(upToCount: limit + 1) ?? Data()
        guard data.count <= limit else { throw CocoaError(.fileReadTooLarge) }
        guard let source = String(data: data, encoding: .utf8) else {
            throw CocoaError(.fileReadInapplicableStringEncoding)
        }

        // Only the bundled renderer is code. Pass the document as a string, never as script.
        guard let script = Bundle.main.url(forResource: "render", withExtension: "js"),
              let context = JSContext(),
              let render = context.evaluateScript(try String(contentsOf: script, encoding: .utf8)),
              let result = render.call(withArguments: [source]), result.isString,
              let html = result.toString() else { throw CocoaError(.fileReadCorruptFile) }
        return Data(html.utf8)
    }
}
