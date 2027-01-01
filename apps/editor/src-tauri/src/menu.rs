use std::collections::HashMap;
use tauri::menu::{
    AboutMetadata, HELP_SUBMENU_ID, Menu, MenuBuilder, MenuEvent, MenuItem, Submenu,
    SubmenuBuilder, WINDOW_SUBMENU_ID,
};
use tauri::{App, AppHandle, Emitter, Manager, State, WebviewWindow, Wry};

pub struct EditorMenu {
    items: HashMap<String, MenuItem<Wry>>,
    recent: Submenu<Wry>,
}

pub fn install(app: &App, bundled: bool) -> tauri::Result<()> {
    let menu = Menu::new(app)?;
    let about = AboutMetadata {
        name: Some(app.package_info().name.clone()),
        version: Some(app.package_info().version.to_string()),
        copyright: app.config().bundle.copyright.clone(),
        authors: app.config().bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };
    let action = |id: &str, title: &str, key: &str| {
        MenuItem::with_id(app, format!("editor:{id}"), title, true, Some(key))
    };
    let settings = action("settings", "Settings…", "CmdOrCtrl+Comma")?;
    let updates = MenuItem::with_id(
        app,
        "editor:check-updates",
        "Check for Updates…",
        bundled,
        None::<&str>,
    )?;
    #[cfg(target_os = "macos")]
    menu.append(
        &SubmenuBuilder::new(app, &app.package_info().name)
            .about(Some(about))
            .item(&updates)
            .separator()
            .item(&settings)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?,
    )?;

    // Contextual items stay disabled until their React controls are mounted.
    let mut items = HashMap::new();
    let mut control = |id: &str, title: &str, key: Option<&str>| -> tauri::Result<_> {
        let item = MenuItem::with_id(app, format!("editor:{id}"), title, false, key)?;
        items.insert(id.to_owned(), item.clone());
        Ok(item)
    };
    let recent = Submenu::new(app, "Open Recent", false)?;
    let mcp = SubmenuBuilder::new(app, "MCP").text("editor:mcp", "Install MCP…");
    #[cfg(unix)]
    let mcp = mcp.item(&control("share-draft", "Toggle Draft Sharing", None)?);
    let file = SubmenuBuilder::new(app, "File")
        .item(&action("new", "New Document", "CmdOrCtrl+N")?)
        .item(&action("new-csv", "New CSV", "CmdOrCtrl+Shift+N")?)
        .text("editor:new-canvas", "New Canvas")
        .separator()
        .item(&action("open", "Open Files…", "CmdOrCtrl+O")?)
        .item(&recent)
        .item(&action("files", "Find File…", "CmdOrCtrl+P")?)
        .item(&action(
            "add-location",
            "Add Location…",
            "CmdOrCtrl+Shift+O",
        )?)
        .separator()
        .item(&action("save", "Save", "CmdOrCtrl+S")?)
        .item(&action("save-as", "Save As…", "CmdOrCtrl+Shift+S")?)
        .item(&control("save-copy", "Save a Copy…", None)?)
        .item(&control("export-pdf", "Export to PDF…", None)?)
        .item(&control("reload", "Reload from Disk…", None)?)
        .separator()
        .item(&control("pin", "Pin Document", None)?)
        .item(&control("page-icon", "Page Icon…", None)?)
        .item(&control("metadata", "Metadata…", None)?)
        .item(&control("history", "Version History…", None)?)
        .item(&control("publish", "Publish…", None)?)
        .item(&mcp.build()?)
        .separator()
        .item(&action("close-tab", "Close Document", "CmdOrCtrl+W")?);
    #[cfg(target_os = "linux")]
    let file = file.item(&action("quit", "Quit", "Ctrl+Q")?);
    #[cfg(target_os = "windows")]
    let file = file.quit();
    menu.append(&file.build()?)?;

    let edit = SubmenuBuilder::new(app, "Edit");
    #[cfg(target_os = "macos")]
    let edit = edit.undo().redo();
    #[cfg(not(target_os = "macos"))]
    let edit = edit.item(&action("undo", "Undo", "Ctrl+Z")?).item(&action(
        "redo",
        "Redo",
        if cfg!(windows) {
            "Ctrl+Y"
        } else {
            "Ctrl+Shift+Z"
        },
    )?);
    let edit = edit
        .separator()
        .cut()
        .copy()
        .item(&control(
            "copy-markdown",
            "Copy as Markdown",
            Some("CmdOrCtrl+Shift+M"),
        )?)
        .paste()
        .select_all()
        .separator()
        .item(&control("copy-file", "Copy Selection to New File…", None)?)
        .item(&control("move-file", "Move Selection to New File…", None)?)
        .item(&control("extract-link", "Extract and Link…", None)?)
        .item(&control("authors", "Who Wrote This?", None)?)
        .separator()
        .item(&action("find", "Find in Document", "CmdOrCtrl+F")?)
        .item(&control("find-next", "Find Next", Some("CmdOrCtrl+G"))?)
        .item(&control(
            "find-previous",
            "Find Previous",
            Some("CmdOrCtrl+Shift+G"),
        )?)
        .item(&action("search", "Search Locations…", "CmdOrCtrl+Shift+F")?);
    #[cfg(not(target_os = "macos"))]
    let edit = edit.separator().item(&settings);
    menu.append(&edit.build()?)?;

    menu.append(
        &SubmenuBuilder::new(app, "Format")
            .item(&control("bold", "Bold", Some("CmdOrCtrl+B"))?)
            .item(&control("italic", "Italic", Some("CmdOrCtrl+I"))?)
            .item(&control(
                "strike",
                "Strikethrough",
                Some("CmdOrCtrl+Shift+X"),
            )?)
            .item(&control("code", "Inline Code", None)?)
            .separator()
            .item(&control("paragraph", "Paragraph", Some("CmdOrCtrl+Alt+0"))?)
            .item(&control("heading-1", "Heading 1", Some("CmdOrCtrl+Alt+1"))?)
            .item(&control("heading-2", "Heading 2", Some("CmdOrCtrl+Alt+2"))?)
            .item(&control("heading-3", "Heading 3", Some("CmdOrCtrl+Alt+3"))?)
            .separator()
            .item(&control(
                "bullet-list",
                "Bullet List",
                Some("CmdOrCtrl+Shift+8"),
            )?)
            .item(&control(
                "ordered-list",
                "Numbered List",
                Some("CmdOrCtrl+Shift+7"),
            )?)
            .item(&control(
                "task-list",
                "Task List",
                Some("CmdOrCtrl+Shift+9"),
            )?)
            .item(&control("quote", "Blockquote", Some("CmdOrCtrl+Shift+B"))?)
            .item(&control(
                "code-block",
                "Code Block",
                Some("CmdOrCtrl+Alt+C"),
            )?)
            .separator()
            .item(&control("table", "Insert Table", None)?)
            .build()?,
    )?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&action("sidebar", "Toggle Sidebar", "CmdOrCtrl+E")?)
        .item(&control(
            "outline",
            "Toggle Outline",
            Some("CmdOrCtrl+Shift+L"),
        )?)
        .item(&control(
            "source",
            "Toggle Source",
            Some("CmdOrCtrl+Shift+E"),
        )?)
        .separator()
        .item(&control("larger", "Larger Text", Some("CmdOrCtrl+Equal"))?)
        .item(&control(
            "smaller",
            "Smaller Text",
            Some("CmdOrCtrl+Minus"),
        )?)
        .item(&action("standard", "Standard Text Size", "CmdOrCtrl+0")?)
        .separator()
        .item(&control("focus", "Toggle Writing Focus", None)?)
        .separator();
    #[cfg(target_os = "macos")]
    let view = view.fullscreen();
    #[cfg(not(target_os = "macos"))]
    let view = view.item(&action("fullscreen", "Toggle Full Screen", "F11")?);
    menu.append(&view.build()?)?;

    menu.append(
        &SubmenuBuilder::new(app, "Notes")
            .item(&action(
                "new-floating-note",
                "New Floating Note",
                crate::notes::NEW_NOTE,
            )?)
            .item(&control("sticky", "Add Sticky", None)?)
            .item(&control("margin-note", "Add Margin Note", None)?)
            .text("editor:capture", "Quick Capture…")
            .text("editor:sticky-board", "Sticky Board")
            .separator()
            .item(&control("stickies", "Toggle Stickies", None)?)
            .item(&control(
                "workspace-stickies",
                "Toggle Workspace Stickies",
                None,
            )?)
            .build()?,
    )?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window");
    #[cfg(target_os = "linux")]
    let window = window
        .text("editor:minimize", "Minimize")
        .text("editor:maximize", "Maximize or Restore");
    #[cfg(not(target_os = "linux"))]
    let window = window.minimize().maximize();
    let window = window
        .separator()
        .item(&control(
            "next-document",
            "Next Document",
            Some("Ctrl+Tab"),
        )?)
        .item(&control(
            "previous-document",
            "Previous Document",
            Some("Ctrl+Shift+Tab"),
        )?)
        .separator()
        .item(&action(
            "small-window",
            "Open in Small Window",
            "CmdOrCtrl+Shift+K",
        )?);
    #[cfg(target_os = "macos")]
    let window = window
        .item(&control("agent", "Ask Agent…", None)?)
        .separator()
        .bring_all_to_front();
    menu.append(&window.build()?)?;

    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "Help")
        .text("editor:help", "Beepky Help")
        .text("editor:welcome", "Welcome to Beepky");
    #[cfg(not(target_os = "macos"))]
    let help = help.separator().item(&updates).about(Some(about));
    menu.append(&help.build()?)?;
    app.manage(EditorMenu { items, recent });
    app.set_menu(menu)?;
    Ok(())
}

// WKWebView no longer has a user gesture after a native menu selection and disk read.
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn copy_sidebar_text(window: WebviewWindow, text: String) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;
    if window.label() != "main" {
        return Err("Copy from the main window.".into());
    }
    let board = NSPasteboard::generalPasteboard();
    board.clearContents();
    // SAFETY: the string pasteboard type is a constant provided by AppKit.
    if !board.setString_forType(&NSString::from_str(&text), unsafe {
        NSPasteboardTypeString
    }) {
        return Err("Couldn’t copy to the clipboard.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn sidebar_context_menu(
    window: WebviewWindow,
    kind: String,
    pinned: bool,
) -> tauri::Result<()> {
    if window.label() != "main" {
        return Ok(());
    }
    let mut popup = MenuBuilder::new(&window);
    let folder = matches!(kind.as_str(), "folder" | "location");
    if folder {
        popup = popup
            .text("editor:sidebar:new", "New Document")
            .text("editor:sidebar:new-csv", "New CSV…")
            .text("editor:sidebar:new-canvas", "New Canvas")
            .separator();
    } else {
        popup = popup.text("editor:sidebar:open", "Open");
        if kind != "draft" {
            popup = popup.text(
                "editor:sidebar:pin",
                if pinned {
                    "Unpin Document"
                } else {
                    "Pin Document"
                },
            );
        }
        popup = popup
            .separator()
            .text("editor:sidebar:copy", "Copy Contents");
    }
    if kind != "draft" {
        popup = popup.text("editor:sidebar:path", "Copy Path");
        #[cfg(target_os = "macos")]
        {
            popup = popup.text("editor:sidebar:finder", "Show in Finder");
        }
    }
    if folder {
        popup = if kind == "location" {
            popup.text("editor:sidebar:settings", "Location Settings…")
        } else {
            popup.text("editor:sidebar:rename", "Rename Folder…")
        };
    } else {
        if kind == "file" {
            popup = popup
                .text("editor:sidebar:duplicate", "Duplicate…")
                .text("editor:sidebar:rename", "Rename…");
        }
        popup = popup
            .separator()
            .text("editor:sidebar:pdf", "Export to PDF…");
        if kind == "file" {
            popup = popup.separator().text(
                "editor:sidebar:delete",
                if cfg!(target_os = "macos") {
                    "Move to Trash…"
                } else {
                    "Delete Permanently…"
                },
            );
        } else if kind == "draft" {
            popup = popup
                .separator()
                .text("editor:sidebar:close", "Close Draft…");
        }
    }
    let popup = popup.build()?;
    #[cfg(target_os = "macos")]
    context_icons(&popup, &popup.items()?);
    window.popup_menu(&popup)
}

#[tauri::command]
pub fn sticky_context_menu(window: WebviewWindow, has_text: bool) -> tauri::Result<()> {
    if window.label() != "main" {
        return Ok(());
    }
    let mut popup = MenuBuilder::new(&window).text("editor:board:open", "Open in Small Window");
    if has_text {
        popup = popup
            .text("editor:board:draft", "Open Copy in Main Editor")
            .separator()
            .text("editor:board:copy", "Copy Contents")
            .text("editor:board:save", "Save Copy…");
    }
    let popup = popup
        .separator()
        .text("editor:board:delete", "Delete Sticky…")
        .build()?;
    #[cfg(target_os = "macos")]
    context_icons(&popup, &popup.items()?);
    window.popup_menu(&popup)
}

#[tauri::command]
pub fn document_context_menu(
    window: WebviewWindow,
    menu: State<'_, EditorMenu>,
    editing: bool,
) -> tauri::Result<()> {
    if window.label() != "main" {
        return Ok(());
    }
    let mut popup = MenuBuilder::new(&window);
    if editing {
        popup = popup.cut().copy().paste().select_all().separator();
    }
    // Reuse the menu bar's live titles, selection guards and command dispatch.
    let actions: &[&str] = if editing {
        &[
            "copy-markdown",
            "margin-note",
            "authors",
            "sticky",
            "stickies",
            "table",
        ]
    } else {
        &[
            "sticky",
            "stickies",
            "pin",
            "page-icon",
            "metadata",
            "source",
            "history",
        ]
    };
    for id in actions {
        if let Some(item) = menu.items.get(*id)
            && item.is_enabled()?
        {
            popup = popup.item(item);
        }
    }
    if !editing {
        popup = popup
            .separator()
            .text("editor:small-window", "Open in Small Window");
    }
    let popup = popup.build()?;
    #[cfg(target_os = "macos")]
    context_icons(&popup, &popup.items()?);
    window.popup_menu(&popup)
}

#[cfg(target_os = "macos")]
fn context_icons(popup: &impl tauri::menu::ContextMenu, items: &[tauri::menu::MenuItemKind<Wry>]) {
    use objc2::{MainThreadMarker, sel};
    use objc2_app_kit::{NSImage, NSMenu};
    use objc2_foundation::NSString;

    if MainThreadMarker::new().is_none() || !objc2::available!(macos = 11.0) {
        return;
    }
    // SAFETY: We're on the main thread and the popup owns this NSMenu.
    // Setting images here preserves native actions and leaves the menu bar alone.
    let menu = unsafe { &*popup.inner_context().ns_menu().cast::<NSMenu>() };
    debug_assert_eq!(items.len(), menu.numberOfItems() as usize);
    for (command, item) in items.iter().zip(menu.itemArray().iter()) {
        let symbol = match command.id().as_ref() {
            "editor:sidebar:open" => "doc",
            "editor:sidebar:finder" => "folder",
            "editor:sidebar:new" => "doc.badge.plus",
            "editor:sidebar:new-csv" => "tablecells",
            "editor:sidebar:new-canvas" => "rectangle.and.pencil.and.ellipsis",
            "editor:sidebar:settings" => "gearshape",
            "editor:sidebar:copy" | "editor:board:copy" => "doc.on.clipboard",
            "editor:board:draft" => "square.and.pencil",
            "editor:board:save" => "square.and.arrow.down",
            "editor:sidebar:path" => "link",
            "editor:sidebar:duplicate" => "doc.on.doc",
            "editor:sidebar:rename" => "pencil",
            "editor:sidebar:pdf" => "square.and.arrow.up",
            "editor:sidebar:delete" | "editor:board:delete" => "trash",
            "editor:sidebar:close" => "xmark",
            "editor:copy-markdown" => "doc.plaintext",
            "editor:margin-note" => "text.bubble",
            "editor:authors" => "person.crop.circle",
            "editor:sticky" => "note.text.badge.plus",
            "editor:stickies" if item.title().to_string() == "Hide Stickies" => "eye.slash",
            "editor:stickies" => "eye",
            "editor:table" => "tablecells",
            "editor:pin" | "editor:sidebar:pin" if item.title().to_string() == "Unpin Document" => {
                "pin.slash"
            }
            "editor:pin" | "editor:sidebar:pin" => "pin",
            "editor:page-icon" => "face.smiling",
            "editor:metadata" => "slider.horizontal.3",
            "editor:source" if item.title().to_string() == "Return to Editor" => {
                "square.and.pencil"
            }
            "editor:source" => "chevron.left.forwardslash.chevron.right",
            "editor:history" => "clock.arrow.circlepath",
            "editor:small-window" | "editor:board:open" => "pip.enter",
            _ => match item.action() {
                Some(action) if action == sel!(cut:) => "scissors",
                Some(action) if action == sel!(copy:) => "doc.on.doc",
                Some(action) if action == sel!(paste:) => "doc.on.clipboard",
                Some(action) if action == sel!(selectAll:) => "rectangle.dashed",
                _ => continue,
            },
        };
        let image = NSImage::imageWithSystemSymbolName_accessibilityDescription(
            &NSString::from_str(symbol),
            None,
        );
        item.setImage(image.as_deref());
    }
}

#[tauri::command]
pub fn update_menu(
    window: WebviewWindow,
    menu: State<'_, EditorMenu>,
    items: Option<HashMap<String, Option<String>>>,
    recent: Option<Vec<String>>,
) -> tauri::Result<()> {
    if window.label() != "main" {
        return Ok(());
    }
    if let Some(items) = items {
        for (id, title) in items {
            if let Some(item) = menu.items.get(&id) {
                if let Some(text) = title.as_ref().filter(|s| !s.is_empty()) {
                    item.set_text(text)?;
                }
                item.set_enabled(title.is_some())?;
            }
        }
    }
    if let Some(paths) = recent {
        let recent = &menu.recent;
        for item in recent.items()? {
            recent.remove(&item)?;
        }
        recent.set_enabled(!paths.is_empty())?;
        for (index, path) in paths.iter().take(10).enumerate() {
            recent.append(&MenuItem::with_id(
                &window,
                format!("editor:recent:{index}"),
                path.replace('&', "&&"),
                true,
                None::<&str>,
            )?)?;
        }
    }
    Ok(())
}

pub fn dispatch(app: &AppHandle, event: MenuEvent) {
    let Some(id) = event.id().as_ref().strip_prefix("editor:") else {
        return;
    };
    if id == "new-floating-note" {
        return crate::notes::open_shortcut(app, true);
    }
    let focused = app
        .webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false));
    if id == "close-tab"
        && let Some(window) = focused.as_ref().filter(|w| w.label() != "main")
    {
        if let Err(error) = window.close() {
            eprintln!("Window action failed: {error}");
        }
        return;
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(window) = &focused {
        let result = match id {
            "fullscreen" => window
                .is_fullscreen()
                .and_then(|full| window.set_fullscreen(!full)),
            "minimize" => window.minimize(),
            "maximize" => window.is_maximized().and_then(|maximized| {
                if maximized {
                    window.unmaximize()
                } else {
                    window.maximize()
                }
            }),
            // Tauri has no predefined undo/redo on Windows or Linux. TipTap
            // owns its history; source, dialogs and stickies use WebView history.
            "undo" => window.eval(
                "document.activeElement?.editor?.commands.undo() ?? document.execCommand('undo')",
            ),
            "redo" => window.eval(
                "document.activeElement?.editor?.commands.redo() ?? document.execCommand('redo')",
            ),
            _ => return dispatch_editor(app, id, window.label() == "main"),
        };
        if let Err(error) = result {
            eprintln!("Window action failed: {error}");
        }
        return;
    }
    dispatch_editor(app, id, focused.is_none_or(|w| w.label() == "main"));
}

fn dispatch_editor(app: &AppHandle, id: &str, main: bool) {
    if (main || id == "quit")
        && let Err(error) = app.emit("editor-action", id)
    {
        eprintln!("Menu action failed: {error}");
    }
}
