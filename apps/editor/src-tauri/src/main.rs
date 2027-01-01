#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod commands;
mod github;
mod incoming;
mod menu;
mod notes;
mod platform;

use beepky_folders::FolderStore;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let context = tauri::generate_context!();
    let mut args = std::env::args_os().skip(1).peekable();
    if args.next_if(|arg| arg == "--mcp").is_some() {
        let id = args
            .next()
            .map(|arg| arg.into_string().map_err(|_| "Invalid MCP folder path"))
            .transpose()?;
        let data = dirs::data_dir()
            .ok_or("Missing application data directory")?
            .join(&context.config().identifier);
        return commands::mcp::serve(&data, id);
    }
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        );
    #[cfg(unix)]
    let builder = builder.manage(platform::draft::DraftBridge::default());
    builder
        .manage(platform::Incoming::new(args))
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
            menu::install(app, bundled)?;
            Ok(())
        })
        .on_menu_event(menu::dispatch)
        .invoke_handler(tauri::generate_handler![
            menu::update_menu,
            menu::document_context_menu,
            menu::sidebar_context_menu,
            menu::sticky_context_menu,
            #[cfg(target_os = "macos")]
            menu::copy_sidebar_text,
            notes::open_note,
            notes::open_note_in_editor,
            notes::note_window,
            notes::note_shortcut,
            notes::open_document_note,
            #[cfg(target_os = "macos")]
            platform::agent::agent_apps,
            #[cfg(target_os = "macos")]
            platform::agent::arrange_agent,
            #[cfg(target_os = "macos")]
            platform::agent::restore_windows,
            #[cfg(target_os = "macos")]
            commands::file_default,
            #[cfg(target_os = "macos")]
            commands::show_in_finder,
            #[cfg(target_os = "macos")]
            commands::cloud_drives,
            #[cfg(target_os = "macos")]
            commands::cloud_location,
            #[cfg(target_os = "macos")]
            commands::location_folders,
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
            commands::mcp::connected_mcp_apps,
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
            commands::move_folder_file,
            commands::delete_folder_file,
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
                    event: WindowEvent::Destroyed,
                    label,
                    ..
                } => {
                    if let Some(id) = label.strip_prefix(notes::DOCUMENT_PREFIX) {
                        let _ = app.emit_to("main", "editor-action", format!("unfloat:draft:{id}"));
                    }
                    return;
                }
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
