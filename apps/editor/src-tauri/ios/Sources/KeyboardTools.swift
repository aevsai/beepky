import UIKit
import WebKit

// Replace field navigation with formatting while editing a note. WebKit
// still owns Done and gets its arrows back for other fields.
@MainActor
final class KeyboardTools: NSObject, WKScriptMessageHandlerWithReply {
    private struct Item: Decodable {
        let id: Int
        let label: String
        let selected, disabled: Bool
    }

    private let symbols = [
        "Start checklist": "checklist", "Remove checklist": "checklist",
        "Attach": "paperclip", "Add table": "tablecells",
        "Bold (⌘B)": "bold", "Italic (⌘I)": "italic", "Strikethrough": "strikethrough",
        "Inline code": "chevron.left.forwardslash.chevron.right",
        "Bullet list": "list.bullet", "Ordered list": "list.number", "Blockquote": "text.quote",
        "Copy Markdown": "doc.on.doc", "Add margin note": "note.text.badge.plus",
        "Undo": "arrow.uturn.backward", "Redo": "arrow.uturn.forward",
        "Focus table": "arrow.up.left.and.arrow.down.right", "Exit table focus": "arrow.down.right.and.arrow.up.left",
        "Wide table": "arrow.left.and.right", "Add row above": "arrow.up.to.line",
        "Add row below": "arrow.down.to.line", "Add column left": "arrow.left.to.line",
        "Add column right": "arrow.right.to.line", "Toggle header row": "tablecells.badge.ellipsis",
    ]
    private let scroll = UIScrollView()
    private var buttons: [UIButton] = []
    private var navigation: (previous: UIBarButtonItem, next: UIBarButtonItem)?

    private func detach() {
        scroll.removeFromSuperview()
        navigation?.previous.customView = nil
        navigation?.next.isHidden = false
        navigation = nil
    }

    private func toolbar(in view: UIView) -> UIToolbar? {
        if let bar = view as? UIToolbar, !bar.isHidden, bar.bounds.width > 240,
           (bar.items?.count ?? 0) >= 3 { return bar }
        for child in view.subviews {
            if let bar = toolbar(in: child) { return bar }
        }
        return nil
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame, let webview = message.webView,
              let json = message.body as? String, json.utf8.count <= 8192,
              let items = try? JSONDecoder().decode([Item].self, from: Data(json.utf8)),
              items.count <= 32 else {
            replyHandler(nil, "Invalid keyboard tools")
            return
        }
        guard !items.isEmpty, let accessory = webview.inputAccessoryView,
              let bar = toolbar(in: accessory) else {
            detach()
            scroll.contentOffset = .zero
            replyHandler(false, nil)
            return
        }
        if scroll.superview !== bar {
            detach()
            // WebKit reuses the same items when focus changes. Keep the leading
            // slot so UIKit draws a shared glass background all the way to Done.
            if let controls = bar.items, controls.count == 4, controls[2].action == nil,
               controls[0].customView == nil, !controls[1].isHidden {
                navigation = (controls[0], controls[1])
                controls[0].customView = UIView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
                controls[1].isHidden = true
            }
            scroll.showsHorizontalScrollIndicator = false
            scroll.contentInsetAdjustmentBehavior = .never
            scroll.translatesAutoresizingMaskIntoConstraints = false
            bar.addSubview(scroll)
            let leading: CGFloat = navigation == nil ? 120 : 20
            let trailing: CGFloat = if #available(iOS 26, *) { 68 } else { 92 }
            NSLayoutConstraint.activate([
                scroll.leadingAnchor.constraint(equalTo: bar.safeAreaLayoutGuide.leadingAnchor, constant: leading),
                scroll.trailingAnchor.constraint(equalTo: bar.safeAreaLayoutGuide.trailingAnchor, constant: -trailing),
                scroll.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
                scroll.heightAnchor.constraint(equalToConstant: 44),
            ])
        }
        // Reset on a switch between table and formatting tools, not when toggling a mark.
        if buttons.first?.tag != items.first?.id { scroll.contentOffset = .zero }
        while buttons.count > items.count { buttons.removeLast().removeFromSuperview() }
        var x: CGFloat = 0
        for (index, item) in items.enumerated() {
            if index == buttons.count {
                let button = UIButton(type: .system)
                button.addAction(UIAction { [weak webview, weak button] _ in
                    guard let button else { return }
                    webview?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('beepky-keyboard', {detail:\(button.tag)}))")
                }, for: .primaryActionTriggered)
                scroll.addSubview(button)
                buttons.append(button)
            }
            let button = buttons[index]
            button.tag = item.id
            button.accessibilityLabel = item.label
            button.accessibilityTraits = item.selected ? [.button, .selected] : .button
            button.isEnabled = !item.disabled
            // Inset only the highlight so adjacent capsules keep their 44 pt tap targets.
            var style = UIButton.Configuration.plain()
            style.cornerStyle = .capsule
            style.contentInsets = .zero
            style.background.backgroundInsets = .init(top: 2, leading: 2, bottom: 2, trailing: 2)
            style.background.backgroundColor = item.selected ? .tertiarySystemFill : .clear
            style.baseForegroundColor = .label
            style.image = symbols[item.label].flatMap { UIImage(systemName: $0) }
            if style.image == nil {
                var title = AttributedString(item.label.replacingOccurrences(of: "Heading ", with: "H"))
                title.font = .systemFont(ofSize: 15, weight: .medium)
                style.attributedTitle = title
            }
            button.configuration = style
            let width = max(44, button.intrinsicContentSize.width + 12)
            button.frame = CGRect(x: x, y: 0, width: width, height: 44)
            x += width
        }
        scroll.contentSize = CGSize(width: x, height: 44)
        replyHandler(true, nil)
    }
}
