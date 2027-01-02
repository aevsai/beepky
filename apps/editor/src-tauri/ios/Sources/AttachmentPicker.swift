import PhotosUI
import QuickLook
import Tauri
import UniformTypeIdentifiers
import Vision
import VisionKit

private struct Attachment: Encodable {
    var photo: Data?
    var text: String?
    var file: String?
    var name: String?

    // Files and movies don't fit inside 512 KB Markdown. A link identifies only
    // a copy made by a system picker, never a path supplied by the document.
    static let directory = URL.applicationSupportDirectory.appending(component: "beepky-attachments")

    static func store(_ name: String, write: (URL) throws -> Void) throws -> Self {
        let id = UUID().uuidString
        let folder = directory.appending(component: id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            try write(folder.appending(component: name))
            return Self(file: id, name: name)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    static func copy(_ url: URL) throws -> Self {
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        guard attributes[.type] as? FileAttributeType == .typeRegular else {
            throw LocationError("Choose a regular file.")
        }
        return try store(url.lastPathComponent) { try FileManager.default.copyItem(at: url, to: $0) }
    }

    static func image(_ image: UIImage, budget: Int) throws -> Self {
        // Re-render to flatten the orientation and exclude camera metadata.
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        for side in [1600, 1000, 640, 360] {
            let scale = min(1, CGFloat(side) / max(image.size.width, image.size.height))
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let data = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.78) { ctx in
                UIColor.white.setFill()
                ctx.fill(ctx.format.bounds)
                image.draw(in: ctx.format.bounds)
            }
            if data.count <= (budget - 128) * 3 / 4 { return Self(photo: data) }
        }
        throw LocationError("This photo won’t fit in the 512 KB note.")
    }

    static func scan(_ scan: VNDocumentCameraScan, text: Bool, budget: Int) throws -> Self {
        if text {
            var pages: [String] = []
            for i in 0..<scan.pageCount {
                guard let image = scan.imageOfPage(at: i).cgImage else { throw LocationError("Couldn’t read this page.") }
                let request = VNRecognizeTextRequest()
                request.automaticallyDetectsLanguage = true
                try VNImageRequestHandler(cgImage: image).perform([request])
                let lines = request.results?.compactMap { $0.topCandidates(1).first?.string } ?? []
                pages.append(lines.joined(separator: "\n"))
            }
            let result = pages.joined(separator: "\n\n")
            guard !result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw LocationError("No text found. Try scanning again in better light.")
            }
            guard result.utf8.count * 2 < budget else { throw LocationError("The scan won’t fit in the 512 KB note.") }
            return Self(text: result)
        }
        return try store("Scan.pdf") { url in
            try UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).writePDF(to: url) { context in
                for i in 0..<scan.pageCount {
                    autoreleasepool {
                        let image = scan.imageOfPage(at: i)
                        let bounds = CGRect(origin: .zero, size: image.size)
                        context.beginPage(withBounds: bounds, pageInfo: [:])
                        image.draw(in: bounds)
                    }
                }
            }
        }
    }
}

@MainActor
final class AttachmentPicker: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate,
    UIImagePickerControllerDelegate, UINavigationControllerDelegate, @MainActor VNDocumentCameraViewControllerDelegate,
    QLPreviewControllerDataSource {
    private var pending: Invoke?
    private var budget = 0
    private var scanText = false
    private var preview: [NSURL] = []

    func present(_ request: Request, from controller: UIViewController, call: Invoke) {
        guard pending == nil else { return call.reject("Finish choosing the current attachment first.") }
        if request.action == .previewAttachment {
            guard let id = request.id.flatMap(UUID.init(uuidString:)),
                  let url = try? FileManager.default.contentsOfDirectory(
                    at: Attachment.directory.appending(component: id.uuidString), includingPropertiesForKeys: nil
                  ).first else { return call.reject("This attachment isn’t available on this device.") }
            if QLPreviewController.canPreview(url as NSURL) {
                preview = [url as NSURL]
                let viewer = QLPreviewController()
                viewer.dataSource = self
                controller.present(viewer, animated: true)
            } else {
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = controller.view
                controller.present(sheet, animated: true)
            }
            return call.resolve(Reply())
        }
        budget = min(request.remaining ?? 0, maxBytes)
        guard budget >= 512 else { return call.reject("Not enough space in this note.") }
        let picker: UIViewController
        switch request.kind {
        case "file":
            let files = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
            files.delegate = self
            picker = files
        case "library":
            var config = PHPickerConfiguration()
            config.filter = .any(of: [.images, .videos])
            let photos = PHPickerViewController(configuration: config)
            photos.delegate = self
            picker = photos
        case "camera":
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else { return call.reject("Camera unavailable.") }
            let camera = UIImagePickerController()
            camera.sourceType = .camera
            camera.mediaTypes = [UTType.image.identifier, UTType.movie.identifier]
            camera.delegate = self
            picker = camera
        case "documents", "text":
            guard VNDocumentCameraViewController.isSupported else { return call.reject("Scanning is unavailable on this device.") }
            scanText = request.kind == "text"
            let scanner = VNDocumentCameraViewController()
            scanner.delegate = self
            picker = scanner
        default: return call.reject("Unknown attachment type.")
        }
        pending = call
        controller.present(picker, animated: true)
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { preview.count }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        preview[index]
    }

    private func finish(_ result: Result<Attachment, Error>) {
        let call = pending
        pending = nil
        switch result {
        case .success(let value): call?.resolve(value)
        case .failure(let error): call?.reject(error.localizedDescription)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(.success(Attachment())) }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { return documentPickerWasCancelled(controller) }
        Task {
            let result = await Task.detached {
                // The picker imported a temporary copy, not the user's original.
                defer { try? FileManager.default.removeItem(at: url) }
                return Result { try Attachment.copy(url) }
            }.value
            finish(result)
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else { return finish(.success(Attachment())) }
        if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
            provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, error in
                // The system deletes this temporary URL when the callback returns.
                let result = Result {
                    guard let url else { throw error ?? LocationError("Couldn’t load the video.") }
                    return try Attachment.copy(url)
                }
                DispatchQueue.main.async { self.finish(result) }
            }
        } else {
            provider.loadObject(ofClass: UIImage.self) { [budget] image, error in
                let result = Result {
                    guard let image = image as? UIImage else { throw error ?? LocationError("Couldn’t load the photo.") }
                    return try Attachment.image(image, budget: budget)
                }
                DispatchQueue.main.async { self.finish(result) }
            }
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        finish(.success(Attachment()))
    }
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        let url = info[.mediaURL] as? URL
        let image = info[.originalImage] as? UIImage
        Task {
            let result = await Task.detached { [budget] in Result {
                if let url { return try Attachment.copy(url) }
                if let image { return try Attachment.image(image, budget: budget) }
                throw LocationError("Couldn’t read the camera capture.")
            } }.value
            finish(result)
        }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        controller.dismiss(animated: true)
        finish(.success(Attachment()))
    }
    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
        controller.dismiss(animated: true)
        finish(.failure(error))
    }
    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        controller.dismiss(animated: true)
        Task {
            let result = await Task.detached { [scanText, budget] in
                Result { try Attachment.scan(scan, text: scanText, budget: budget) }
            }.value
            finish(result)
        }
    }
}
