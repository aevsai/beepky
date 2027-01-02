import UIKit
import WebKit

// WebKit owns layout, semantics and actions. UIKit supplies the material, hit
// testing and press interaction. Never accept a script or command from the page.
@available(iOS 26.0, *)
@MainActor
final class GlassButtons: NSObject, WKScriptMessageHandlerWithReply {
    private struct Item: Decodable, Equatable {
        let id: Int
        let x, y, width, height: CGFloat
        let symbol, title: String
        let accent, dark, disabled, grouped: Bool
        let opacity: CGFloat
    }

    private let homeTools = UIVisualEffectView(effect: UIGlassEffect())
    private var buttons: [Int: UIButton] = [:]
    private var previous: [Int: Item] = [:]
    private let yellow = UIColor(red: 1, green: 218 / 255, blue: 84 / 255, alpha: 1)

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame, let webview = message.webView,
              let json = message.body as? String, json.utf8.count <= 32768,
              let items = try? JSONDecoder().decode([Item].self, from: Data(json.utf8)),
              items.count <= 32, items.allSatisfy({
                  (0...1).contains($0.opacity) && $0.width > 0 && $0.width <= 600 && $0.height > 0 && $0.height <= 100 &&
                  abs($0.x) < 10000 && abs($0.y) < 10000 && $0.symbol.utf8.count <= 64
              }) else {
            replyHandler(nil, "Invalid button layout")
            return
        }
        // Search and Settings share a single glass surface, not overlapping lenses.
        let tools = items.filter(\.grouped)
        if let first = tools.first {
            homeTools.frame = tools.reduce(CGRect.null) { rect, item in
                rect.union(CGRect(x: item.x, y: item.y, width: item.width, height: item.height))
            }.insetBy(dx: -6, dy: -2)
            homeTools.cornerConfiguration = .capsule()
            homeTools.overrideUserInterfaceStyle = first.dark ? .dark : .light
            homeTools.alpha = first.opacity
            if homeTools.superview == nil { webview.addSubview(homeTools) }
        } else {
            homeTools.removeFromSuperview()
        }
        let active = Set(items.map(\.id))
        for id in buttons.keys where !active.contains(id) {
            buttons.removeValue(forKey: id)?.removeFromSuperview()
            previous[id] = nil
        }
        for item in items {
            let id = item.id
            let button: UIButton
            if let existing = buttons[id] {
                button = existing
            } else {
                button = UIButton(type: .system)
                // The original button remains in the document's VoiceOver order.
                button.accessibilityElementsHidden = true
                button.isAccessibilityElement = false
                button.addAction(UIAction { [weak webview] _ in
                    webview?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('beepky-glass', {detail:\(id)}))")
                }, for: .primaryActionTriggered)
                buttons[id] = button
            }
            let parent = item.grouped ? homeTools.contentView : webview
            if button.superview !== parent { parent.addSubview(button) }
            let rect = CGRect(x: item.x, y: item.y, width: item.width, height: item.height)
            button.frame = parent.convert(rect, from: webview)
            button.alpha = item.grouped ? 1 : item.opacity
            // Moving a button must not rebuild its glass material on every frame.
            let old = previous.updateValue(item, forKey: id)
            if let old, old.symbol == item.symbol, old.title == item.title, old.dark == item.dark,
               old.accent == item.accent, old.disabled == item.disabled, old.grouped == item.grouped,
               old.height == item.height { continue }
            button.overrideUserInterfaceStyle = item.dark ? .dark : .light
            button.isEnabled = !item.disabled
            // An opaque tint hides the glass when content scrolls behind the button.
            button.tintColor = item.accent ? yellow.withAlphaComponent(item.dark ? 0.24 : 0.4) : .label
            var style: UIButton.Configuration = item.grouped ? .plain() : item.accent ? .prominentGlass() : .glass()
            style.cornerStyle = .capsule
            let ink = item.dark ? yellow : UIColor(red: 49 / 255, green: 39 / 255, blue: 27 / 255, alpha: 1)
            style.baseForegroundColor = item.accent ? ink : .label
            style.contentInsets = .zero
            if !item.symbol.isEmpty {
                let size: CGFloat = item.height >= 54 ? 21 : item.title.isEmpty ? 18 : 15
                let image = UIImage(systemName: item.symbol)
                // Keep the glyph opaque independently of the glass tint.
                style.image = item.accent ? image?.withTintColor(ink, renderingMode: .alwaysOriginal) : image
                style.preferredSymbolConfigurationForImage = .init(pointSize: size, weight: .medium)
            }
            if !item.title.isEmpty {
                style.title = item.title
                style.titleLineBreakMode = .byTruncatingTail
                style.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
                    var attributes = incoming
                    attributes.font = .systemFont(ofSize: 14, weight: .medium)
                    return attributes
                }
                style.imagePadding = item.accent ? 2 : 8
                let inset: CGFloat = item.accent ? 4 : 14
                style.contentInsets = .init(top: 0, leading: inset, bottom: 0, trailing: inset)
                if !item.accent { button.contentHorizontalAlignment = .leading }
            }
            button.configuration = style
        }
        replyHandler(true, nil)
    }
}
