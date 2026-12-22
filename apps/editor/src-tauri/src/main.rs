mod commands;
mod platform;

use beepky_folders::FolderStore;
use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let context = tauri::generate_context!();
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == "--mcp") {
        let id = args
            .next()
            .and_then(|arg| arg.into_string().ok())
            .ok_or("Expected a location ID after --mcp")?;
        let data = dirs::data_dir().ok_or("Missing application data directory")?;
        let store = FolderStore::new(
            data.join(&context.config().identifier)
                .join(".folder-grants"),
        );
        return commands::mcp::serve(store, id);
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(platform::draft::DraftBridge::default())
        .manage(platform::Incoming::default())
        .manage(platform::SmallWindow::default())
        .setup(|app| {
            app.manage(FolderStore::new(
                app.path().app_data_dir()?.join(".folder-grants"),
            ));
            let menu = Menu::default(app.handle())?;
            for item in menu.items()? {
                let MenuItemKind::Submenu(submenu) = item else {
                    continue;
                };
                let action =
                    |id, title, shortcut| MenuItem::with_id(app, id, title, true, Some(shortcut));
                let title = submenu.text()?;
                if title == "File" {
                    submenu.prepend_items(&[
                        &action("new", "New Document", "CmdOrCtrl+N")?,
                        &MenuItem::with_id(app, "new-csv", "New CSV", true, None::<&str>)?,
                        &action("open", "Open File…", "CmdOrCtrl+O")?,
                        &action("files", "Find File…", "CmdOrCtrl+P")?,
                        &action("add-location", "Add Location…", "CmdOrCtrl+Shift+O")?,
                        &MenuItem::with_id(
                            app,
                            "add-icloud",
                            "Add iCloud Drive Folder…",
                            true,
                            None::<&str>,
                        )?,
                        &PredefinedMenuItem::separator(app)?,
                        &action("save", "Save", "CmdOrCtrl+S")?,
                        &action("save-as", "Save As…", "CmdOrCtrl+Shift+S")?,
                        &MenuItem::with_id(
                            app,
                            "save-icloud",
                            "Save to iCloud Drive…",
                            true,
                            None::<&str>,
                        )?,
                        &PredefinedMenuItem::separator(app)?,
                    ])?;
                } else if title == "Edit" {
                    submenu.append_items(&[
                        &PredefinedMenuItem::separator(app)?,
                        &action("find", "Find in Document", "CmdOrCtrl+F")?,
                        &action("search", "Search Locations", "CmdOrCtrl+Shift+F")?,
                    ])?;
                } else if title == "View" {
                    submenu.prepend_items(&[
                        &action("small-window", "Toggle Small Window", "CmdOrCtrl+Shift+K")?,
                        &action("sidebar", "Toggle Sidebar", "CmdOrCtrl+E")?,
                        &action("outline", "Toggle Outline", "CmdOrCtrl+Shift+L")?,
                    ])?;
                } else if title == app.package_info().name {
                    submenu.insert(&action("settings", "Settings…", "CmdOrCtrl+Comma")?, 1)?;
                }
            }
            app.set_menu(menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if matches!(
                id,
                "new"
                    | "new-csv"
                    | "open"
                    | "save"
                    | "save-as"
                    | "save-icloud"
                    | "add-location"
                    | "add-icloud"
                    | "sidebar"
                    | "outline"
                    | "small-window"
                    | "settings"
                    | "find"
                    | "files"
                    | "search"
            ) && let Err(error) = app.emit("editor-action", id)
            {
                eprintln!("Menu action failed: {error}");
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::toggle_small_window,
            #[cfg(target_os = "macos")]
            commands::markdown_default,
            commands::open_folder,
            commands::open_file,
            commands::incoming_files,
            commands::save_destination,
            commands::disconnect_folder,
            commands::folder_files,
            commands::file_title,
            commands::find_files,
            commands::read_image,
            commands::mcp::mcp_config,
            commands::mcp::install_mcp,
            commands::mcp::share_draft,
            commands::mcp::stop_sharing,
            commands::mcp::draft_reply,
            commands::file_git,
            commands::project_git,
            commands::save_folder_file,
            commands::quit
        ])
        .build(context)?
        .run(|app, event| {
            // Cmd+Q bypasses the window's close request. Both must consult the live draft.
            match event {
                RunEvent::WindowEvent {
                    event: WindowEvent::CloseRequested { api, .. },
                    ..
                } => api.prevent_close(),
                RunEvent::ExitRequested {
                    code: None, api, ..
                } => api.prevent_exit(),
                _ if app.state::<platform::Incoming>().enqueue(&event) => {
                    if let Err(error) = app.emit("editor-action", "incoming") {
                        eprintln!("Could not signal Finder open: {error}");
                    }
                    return;
                }
                _ => return,
            }
            if let Err(error) = app.emit("editor-action", "quit") {
                eprintln!("Could not request close: {error}");
            }
        });
    Ok(())
}
