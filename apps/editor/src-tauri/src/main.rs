#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod commands;
mod github;
mod incoming;
mod notes;
mod platform;

use beepky_folders::FolderStore;
use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let context = tauri::generate_context!();
    let mut args = std::env::args_os().skip(1).peekable();
    if args.next_if(|arg| arg == "--mcp").is_some() {
        let id = args
            .next()
            .and_then(|arg| arg.into_string().ok())
            .ok_or("Expected a folder path after --mcp")?;
        let data = dirs::data_dir().ok_or("Missing application data directory")?;
        let store = FolderStore::new(
            data.join(&context.config().identifier)
                .join(".folder-grants"),
        );
        return commands::mcp::serve(store, id);
    }
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(unix)]
    let builder = builder.manage(platform::draft::DraftBridge::default());
    builder
        .manage(platform::Incoming::new(args))
        .manage(platform::SmallWindow::default())
        .setup(|app| {
            app.manage(FolderStore::new(
                app.path().app_data_dir()?.join(".folder-grants"),
            ));
            // Never let the updater replace an unbundled development binary's directory.
            #[cfg(target_os = "macos")]
            let bundled = std::env::current_exe()?
                .parent()
                .is_some_and(|path| path.ends_with("Contents/MacOS"));
            #[cfg(not(target_os = "macos"))]
            let bundled = tauri::utils::platform::bundle_type().is_some();
            if bundled {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            // An unsupported desktop shortcut service must not prevent editing files.
            if let Err(error) = app
                .handle()
                .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            {
                eprintln!("Global shortcuts unavailable: {error}");
            }
            let menu = Menu::default(app.handle())?;
            #[cfg(target_os = "linux")]
            menu.prepend(&tauri::menu::Submenu::new(app, "File", true)?)?;
            #[cfg(not(target_os = "macos"))]
            menu.insert(&tauri::menu::Submenu::new(app, "View", true)?, 2)?;
            for item in menu.items()? {
                let MenuItemKind::Submenu(submenu) = item else {
                    continue;
                };
                let action =
                    |id, title, shortcut| MenuItem::with_id(app, id, title, true, Some(shortcut));
                let title = submenu.text()?;
                if (cfg!(target_os = "macos") && title == app.package_info().name)
                    || (!cfg!(target_os = "macos") && title == "Help")
                {
                    submenu.insert(
                        &MenuItem::with_id(
                            app,
                            "check-updates",
                            "Check for Updates…",
                            bundled,
                            None::<&str>,
                        )?,
                        1,
                    )?;
                }
                if title == "File" {
                    submenu.prepend_items(&[
                        &action("new", "New Document", "CmdOrCtrl+N")?,
                        &MenuItem::with_id(app, "new-csv", "New CSV", true, None::<&str>)?,
                        &action("open", "Open File…", "CmdOrCtrl+O")?,
                        &action("files", "Find File…", "CmdOrCtrl+P")?,
                        &action("add-location", "Add Location…", "CmdOrCtrl+Shift+O")?,
                        &PredefinedMenuItem::separator(app)?,
                        &action("save", "Save", "CmdOrCtrl+S")?,
                        &action("save-as", "Save As…", "CmdOrCtrl+Shift+S")?,
                        &PredefinedMenuItem::separator(app)?,
                    ])?;
                    #[cfg(target_os = "linux")]
                    submenu.append(&action("quit", "Quit", "Ctrl+Q")?)?;
                } else if title == "Edit" {
                    #[cfg(not(target_os = "macos"))]
                    submenu.append(&action("settings", "Settings…", "Ctrl+Comma")?)?;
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
            if id != "quit"
                && app
                    .webview_windows()
                    .values()
                    .any(|w| w.label() != "main" && w.is_focused().unwrap_or(false))
            {
                return;
            }
            if matches!(
                id,
                "new"
                    | "quit"
                    | "new-csv"
                    | "open"
                    | "save"
                    | "save-as"
                    | "add-location"
                    | "sidebar"
                    | "outline"
                    | "small-window"
                    | "settings"
                    | "check-updates"
                    | "find"
                    | "files"
                    | "search"
            ) && let Err(error) = app.emit("editor-action", id)
            {
                eprintln!("Menu action failed: {error}");
            }
        })
        .invoke_handler(tauri::generate_handler![
            notes::open_note,
            notes::note_window,
            notes::capture_shortcut,
            commands::toggle_small_window,
            #[cfg(target_os = "macos")]
            platform::agent::agent_apps,
            #[cfg(target_os = "macos")]
            platform::agent::arrange_agent,
            #[cfg(target_os = "macos")]
            platform::agent::restore_windows,
            #[cfg(target_os = "macos")]
            commands::markdown_default,
            commands::open_folder,
            commands::restore_locations,
            commands::open_file,
            commands::incoming_files,
            commands::save_destination,
            commands::disconnect_folder,
            commands::folder_files,
            commands::watch::watch_locations,
            commands::file_title,
            commands::file_icon_header,
            commands::find_files,
            commands::folder_images,
            commands::read_image,
            commands::mcp::mcp_config,
            commands::mcp::install_mcp,
            #[cfg(unix)]
            commands::mcp::share_draft,
            #[cfg(unix)]
            commands::mcp::stop_sharing,
            #[cfg(unix)]
            commands::mcp::draft_reply,
            commands::git_repositories,
            commands::set_git_trust,
            commands::file_git,
            commands::project_git,
            commands::save_folder_file,
            commands::quit
        ])
        .build(context)?
        .run(|app, event| {
            // Cmd+Q bypasses the window's close request. Both must consult the live draft.
            match event {
                #[cfg(target_os = "macos")]
                RunEvent::Exit => platform::agent::restore_chat(),
                RunEvent::WindowEvent {
                    event: WindowEvent::CloseRequested { api, .. },
                    label,
                    ..
                } if label == "main" => api.prevent_close(),
                RunEvent::ExitRequested {
                    code: None, api, ..
                } => api.prevent_exit(),
                _ if app.state::<platform::Incoming>().enqueue(&event) => {
                    if let Err(error) = app.emit("editor-action", "incoming") {
                        eprintln!("Could not signal file open: {error}");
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
