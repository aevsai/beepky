//! Tile one existing app window. Never inspect window contents or send keystrokes.
use super::Frame;
use objc2::{AnyThread, MainThreadMarker, rc::autoreleasepool};
use objc2_app_kit::{
    NSApplicationActivationOptions, NSApplicationActivationPolicy, NSBitmapImageFileType,
    NSBitmapImageRep, NSRunningApplication, NSWorkspace,
};
use objc2_application_services::{
    AXError, AXIsProcessTrustedWithOptions, AXUIElement, AXValue, AXValueType,
    kAXTrustedCheckOptionPrompt,
};
use objc2_core_foundation::{
    CFBoolean, CFDictionary, CFRetained, CFString, CFType, CGPoint, CGSize, ConcreteType,
};
use objc2_foundation::{NSDataBase64EncodingOptions, NSDictionary, NSRect, NSString};
use serde::Serialize;
use std::{cell::RefCell, ptr::NonNull};
use tauri::{LogicalPosition, LogicalSize, WebviewWindow};

#[derive(Serialize)]
pub struct App {
    pid: i32,
    name: String,
    #[serde(rename = "bundleId")]
    bundle_id: Option<String>,
    icon: Option<String>,
}

fn app_icon(app: &NSRunningApplication) -> Option<String> {
    let icon = app.icon()?;
    let mut rect = NSRect::new(CGPoint::ZERO, CGSize::new(64., 64.));
    // The destination rect lives through the call; no drawing hints or PNG properties.
    let png = unsafe {
        let image = icon.CGImageForProposedRect_context_hints(&mut rect, None, None)?;
        NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &image)
            .representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())?
    };
    let data = png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty());
    Some(format!("data:image/png;base64,{data}"))
}

fn eligible(app: &NSRunningApplication) -> bool {
    app.activationPolicy() == NSApplicationActivationPolicy::Regular
        && !app.isTerminated()
        && app.processIdentifier() > 0
        && app.processIdentifier() as u32 != std::process::id()
}

#[tauri::command(async)]
pub fn agent_apps() -> Vec<App> {
    autoreleasepool(|_| {
        NSWorkspace::sharedWorkspace()
            .runningApplications()
            .iter()
            .filter(|app| eligible(app))
            .filter_map(|app| {
                Some(App {
                    pid: app.processIdentifier(),
                    name: app.localizedName()?.to_string(),
                    bundle_id: app.bundleIdentifier().map(|id| id.to_string()),
                    icon: app_icon(&app),
                })
            })
            .collect()
    })
}

// Keep the exact window, not whichever window happens to be focused at restore time.
struct Pair {
    editor: Frame,
    chat: CFRetained<AXUIElement>,
    position: CFRetained<AXValue>,
    size: CFRetained<AXValue>,
}

thread_local! {
    static PAIR: RefCell<Option<Pair>> = const { RefCell::new(None) };
}

fn attribute<T: ConcreteType>(element: &AXUIElement, key: &str) -> Option<CFRetained<T>> {
    let mut value = std::ptr::null();
    // Copy returns a retained CF object on success. Check its runtime type before use.
    unsafe {
        if element.copy_attribute_value(&CFString::from_str(key), NonNull::from(&mut value))
            != AXError::Success
        {
            return None;
        }
        CFRetained::<CFType>::from_raw(NonNull::new(value.cast_mut())?)
            .downcast()
            .ok()
    }
}

const RESIZE_ERROR: &str =
    "Can’t move this window. Choose a resizable window that isn’t minimized or full screen.";

fn set(window: &AXUIElement, key: &str, value: &AXValue) -> Result<(), String> {
    // Only AXPosition and AXSize are written, with the corresponding geometry types.
    if unsafe { window.set_attribute_value(&CFString::from_str(key), value) } == AXError::Success {
        Ok(())
    } else {
        Err(RESIZE_ERROR.into())
    }
}

fn split(width: f64, chat: f64) -> Result<f64, String> {
    let editor = width - chat - 8.;
    if editor < 420. || !editor.is_finite() || chat <= 0. {
        return Err("These windows won’t fit side by side on this display.".into());
    }
    Ok(editor)
}

impl Pair {
    fn arrange(&self, window: &WebviewWindow) -> Result<(), String> {
        let monitor = window
            .current_monitor()
            .map_err(|e| e.to_string())?
            .ok_or("No display found.")?;
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let origin = area.position.to_logical::<f64>(scale);
        let available = area.size.to_logical::<f64>(scale);
        let width = (available.width * 0.3).round().clamp(360., 540.);
        let mut size = CGSize::new(width, available.height);
        // AX operates in global, top-left logical points, including on Retina displays.
        // Each pointer below matches its AXValueType and lives through the call.
        unsafe {
            let requested = AXValue::new(AXValueType::CGSize, NonNull::from(&mut size).cast())
                .ok_or(RESIZE_ERROR)?;
            set(&self.chat, "AXSize", &requested)?;
            // Some clients enforce a wider minimum than the requested sidebar.
            let actual = attribute::<AXValue>(&self.chat, "AXSize").ok_or(RESIZE_ERROR)?;
            if !actual.value(AXValueType::CGSize, NonNull::from(&mut size).cast()) {
                return Err(RESIZE_ERROR.into());
            }
        }
        let left = split(available.width, size.width)?;
        let mut point = CGPoint::new(origin.x + available.width - size.width, origin.y);
        let position =
            unsafe { AXValue::new(AXValueType::CGPoint, NonNull::from(&mut point).cast()) }
                .ok_or(RESIZE_ERROR)?;
        set(&self.chat, "AXPosition", &position)?;
        if self.editor.maximized {
            window.unmaximize().map_err(|e| e.to_string())?;
        }
        window
            .set_size(LogicalSize::new(left, available.height))
            .and_then(|_| window.set_position(LogicalPosition::new(origin.x, origin.y)))
            .map_err(|e| e.to_string())
    }

    fn restore_chat(&self) {
        // The user may already have closed this window or quit the other app.
        let _ = set(&self.chat, "AXPosition", &self.position);
        let _ = set(&self.chat, "AXSize", &self.size);
    }
}

#[tauri::command]
pub fn arrange_agent(
    window: WebviewWindow,
    pid: Option<i32>,
    name: String,
    bundle_id: Option<String>,
) -> Result<(), String> {
    MainThreadMarker::new().ok_or("Window layout requires the main thread.")?;
    if PAIR.with_borrow(Option::is_some) || window.is_fullscreen().map_err(|e| e.to_string())? {
        return Err("Restore the windows or leave full screen before arranging them.".into());
    }
    let app = if let Some(pid) = pid {
        NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
    } else {
        // Never guess between multiple instances of a remembered app.
        let id = bundle_id
            .filter(|id| !id.is_empty())
            .ok_or("Choose an app.")?;
        let running =
            NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(&id));
        let mut matches = running.iter().filter(|app| eligible(app));
        let first = matches.next();
        if matches.next().is_some() {
            return Err(format!(
                "Multiple copies of {name} are open. Choose one below."
            ));
        }
        first
    }
    .filter(|app| eligible(app) && app.localizedName().is_some_and(|n| n.to_string() == name))
    .ok_or_else(|| format!("Open {name} and refresh the list, or choose another app."))?;
    let pid = app.processIdentifier();
    // Prompt only after the user chooses the app, never when listing applications.
    let options = CFDictionary::from_slices(
        &[unsafe { kAXTrustedCheckOptionPrompt }],
        &[CFBoolean::new(true)],
    );
    if !unsafe { AXIsProcessTrustedWithOptions(Some(options.as_opaque())) } {
        return Err(
            "Allow Beepky in System Settings → Privacy & Security → Accessibility, then try again."
                .into(),
        );
    }
    let application = unsafe { AXUIElement::new_application(pid) };
    unsafe { application.set_messaging_timeout(0.75) };
    let chat = attribute::<AXUIElement>(&application, "AXMainWindow")
        .or_else(|| attribute(&application, "AXFocusedWindow"))
        .ok_or_else(|| format!("Open a window in {name}, then try again."))?;
    unsafe { chat.set_messaging_timeout(0.75) };
    if ["AXFullScreen", "AXMinimized"]
        .iter()
        .any(|key| attribute::<CFBoolean>(&chat, key).is_some_and(|v| v.as_bool()))
    {
        return Err(RESIZE_ERROR.into());
    }
    let pair = Pair {
        editor: Frame::capture(&window).map_err(|e| e.to_string())?,
        position: attribute(&chat, "AXPosition").ok_or(RESIZE_ERROR)?,
        size: attribute(&chat, "AXSize").ok_or(RESIZE_ERROR)?,
        chat,
    };
    if let Err(error) = pair.arrange(&window) {
        pair.restore_chat();
        let _ = pair.editor.restore(&window);
        return Err(error);
    }
    if !app.activateWithOptions(NSApplicationActivationOptions::empty()) {
        pair.restore_chat();
        let _ = pair.editor.restore(&window);
        return Err(format!("Couldn’t bring {name} to the front."));
    }
    PAIR.set(Some(pair));
    Ok(())
}

#[tauri::command]
pub fn restore_windows(window: WebviewWindow) -> Result<(), String> {
    MainThreadMarker::new().ok_or("Window layout requires the main thread.")?;
    if window.is_fullscreen().map_err(|e| e.to_string())? {
        return Err("Leave full screen before restoring windows.".into());
    }
    if let Some(pair) = PAIR.take() {
        pair.restore_chat();
        pair.editor.restore(&window).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn restore_chat() {
    if let Some(pair) = PAIR.take() {
        pair.restore_chat();
    }
}

#[test]
fn sidebar_uses_actual_client_width_and_preserves_editor_minimum() {
    assert_eq!(split(1440., 432.).unwrap(), 1000.);
    assert_eq!(split(1440., 760.).unwrap(), 672.);
    assert!(split(1024., 760.).is_err());
}
