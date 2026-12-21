// While Timothy works: the widget (a small see-through window at the top right) and the
// menu bar item. Both follow the engine's GET /presence, asked here every 1.5 s, so they
// work with the main window closed. AppKit allows window and status item changes only on
// the main thread (removing the item elsewhere crashes the app), so `Ui` is only touched
// there; the engine is asked from threads of their own.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::utils::config::WindowEffectsConfig;
use tauri::window::{Effect, EffectState};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::watch;

use crate::{Engine, EngineStatus};

const WIDGET: &str = "widget";
const TRAY: &str = "timothy";
const WIDGET_WIDTH: f64 = 320.0;
const WIDGET_HEIGHT: f64 = 56.0;
const MARGIN: f64 = 12.0;
const POLL: Duration = Duration::from_millis(1500);
const NEEDS: [(&str, &str); 4] = [("15m", "15 minutes"), ("1h", "An hour"), ("today", "The rest of today"), ("done", "Until I'm done")];

#[derive(Clone, Default, PartialEq, Deserialize)]
struct Presence {
    working: bool,
    line: Option<String>,
    // "build" or "dream"; none when there's nothing to pause
    pause: Option<String>,
    widget: bool,
}

#[derive(Default)]
pub struct Ui {
    presence: Presence,
    // You hid the widget: until he stops working
    hidden: bool,
    tray: Option<TrayIcon>,
    radius: f64,
}

/// One request to the engine; the body when it answers 2xx
fn call(status: &watch::Receiver<EngineStatus>, method: &str, path: &str, body: &str) -> Option<String> {
    let EngineStatus::Ready { url, token } = status.borrow().clone() else { return None };
    let host = url.strip_prefix("http://")?.to_string();
    let mut stream = TcpStream::connect(&host).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut response = String::new();
    stream.read_to_string(&mut response).ok()?;
    let (head, body) = response.split_once("\r\n\r\n")?;
    head.starts_with("HTTP/1.1 2").then(|| body.to_string())
}

/// Asks the engine what he's doing, for the app's whole life
pub fn watch_engine(app: AppHandle, status: watch::Receiver<EngineStatus>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(POLL);
        let presence: Presence = call(&status, "GET", "/presence", "").and_then(|b| serde_json::from_str(&b).ok()).unwrap_or_default();
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let ui = handle.state::<Mutex<Ui>>();
            let mut ui = ui.lock().unwrap();
            if ui.presence == presence {
                return;
            }
            if !presence.working {
                ui.hidden = false;
            }
            ui.presence = presence;
            refresh(&handle, &mut ui);
        });
    });
}

// Main thread only
fn refresh(app: &AppHandle, ui: &mut Ui) {
    let p = ui.presence.clone();
    if p.working && p.widget && !ui.hidden {
        show_widget(app);
    } else if let Some(w) = app.get_webview_window(WIDGET) {
        let _ = w.hide();
    }
    if !p.working {
        if ui.tray.take().is_some() {
            let _ = app.remove_tray_by_id(TRAY);
        }
        return;
    }
    let Ok(menu) = tray_menu(app, &p, ui.hidden && p.widget) else { return };
    let line = p.line.clone().unwrap_or_default();
    match &ui.tray {
        Some(tray) => {
            let _ = tray.set_menu(Some(menu));
            let _ = tray.set_tooltip(Some(&line));
        }
        None => {
            ui.tray = TrayIconBuilder::with_id(TRAY)
                .icon(ball())
                .icon_as_template(true)
                .tooltip(&line)
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| on_menu(app, event))
                .build(app)
                .ok();
        }
    }
}

fn tray_menu<R: Runtime>(app: &AppHandle<R>, p: &Presence, offer_widget: bool) -> tauri::Result<Menu<R>> {
    let status = MenuItem::with_id(app, "status", p.line.as_deref().unwrap_or("Working"), false, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let pause: Box<dyn IsMenuItem<R>> = match p.pause.as_deref() {
        Some("build") => {
            let needs = NEEDS
                .iter()
                .map(|(need, label)| MenuItem::with_id(app, format!("pause:{need}"), *label, true, None::<&str>))
                .collect::<tauri::Result<Vec<_>>>()?;
            let items: Vec<&dyn IsMenuItem<R>> = needs.iter().map(|i| i as &dyn IsMenuItem<R>).collect();
            Box::new(Submenu::with_id_and_items(app, "pause", "Pause work", true, &items)?)
        }
        // A dream just stops, like Stop
        Some(_) => Box::new(MenuItem::with_id(app, "pause:15m", "Pause work", true, None::<&str>)?),
        None => Box::new(MenuItem::with_id(app, "pause", "Pause work", false, None::<&str>)?),
    };
    let show = MenuItem::with_id(app, "show_widget", "Show widget", true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open Hey Timothy", true, None::<&str>)?;
    let mut items: Vec<&dyn IsMenuItem<R>> = vec![&status, &separator, pause.as_ref()];
    if offer_widget {
        items.push(&show);
    }
    items.push(&open);
    Menu::with_items(app, &items)
}

// Runs on the main thread; the engine call moves to a thread of its own
fn on_menu(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref().to_string();
    if id == "open" {
        open_main(app);
    } else if id == "show_widget" {
        let ui = app.state::<Mutex<Ui>>();
        let mut ui = ui.lock().unwrap();
        ui.hidden = false;
        refresh(app, &mut ui);
    } else if let Some(need) = id.strip_prefix("pause:") {
        let status = app.state::<Engine>().status.clone();
        let body = format!("{{\"need\":\"{need}\"}}");
        std::thread::spawn(move || call(&status, "POST", "/now/pause", &body));
    }
}

pub fn open_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

fn effects(height: f64) -> WindowEffectsConfig {
    WindowEffectsConfig {
        // Liquid Glass where macOS has it, else the popover material; both follow light and dark
        effects: vec![Effect::LiquidGlassRegular, Effect::Popover],
        // He's never the active window, and the glass must not go flat for it
        state: Some(EffectState::Active),
        // A capsule while it's one row, softer corners when it grows
        radius: Some(if height <= 64.0 { height / 2.0 } else { 18.0 }),
        color: None,
        interactive: false,
    }
}

fn show_widget(app: &AppHandle) {
    let window = match app.get_webview_window(WIDGET) {
        Some(w) => w,
        None => match build_widget(app) {
            Ok(w) => w,
            Err(e) => return eprintln!("could not open the widget: {e}"),
        },
    };
    if !window.is_visible().unwrap_or(false) {
        place(&window);
        let _ = window.show();
    }
}

fn build_widget(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, WIDGET, WebviewUrl::App("widget.html".into()))
        // No title and (below) not a standard window: tiling window managers like AeroSpace
        // then leave it alone as a popup instead of hiding it on other workspaces
        .title("")
        // inner_size marks the window focused, so focus is set after it
        .inner_size(WIDGET_WIDTH, WIDGET_HEIGHT)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .effects(effects(WIDGET_HEIGHT))
        .visible(false)
        .build()?;
    as_popup(&window);
    Ok(window)
}

#[cfg(target_os = "macos")]
fn as_popup(window: &WebviewWindow) {
    use objc2_app_kit::{NSAccessibility, NSAccessibilityFloatingWindowSubrole, NSWindow};
    let Ok(ptr) = window.ns_window() else { return };
    // SAFETY: Tauri's pointer to this window's live NSWindow; we're on the main thread
    let ns_window = unsafe { &*(ptr as *const NSWindow) };
    ns_window.setAccessibilitySubrole(Some(unsafe { NSAccessibilityFloatingWindowSubrole }));
}

#[cfg(not(target_os = "macos"))]
fn as_popup(_: &WebviewWindow) {}

/// Top right of the main screen, below the menu bar
fn place(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.primary_monitor() else { return };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let x = (area.position.x as f64 + area.size.width as f64) / scale - WIDGET_WIDTH - MARGIN;
    let y = area.position.y as f64 / scale + MARGIN;
    let _ = window.set_position(LogicalPosition::new(x, y));
}

/// The widget page's height, as it measures it
#[tauri::command]
pub async fn widget_fit(app: AppHandle, height: f64) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window(WIDGET) else { return };
        let height = height.clamp(40.0, 400.0);
        let _ = window.set_size(LogicalSize::new(WIDGET_WIDTH, height));
        let ui = handle.state::<Mutex<Ui>>();
        let mut ui = ui.lock().unwrap();
        let radius = effects(height).radius.unwrap_or_default();
        if ui.radius != radius {
            ui.radius = radius;
            let _ = window.set_effects(effects(height));
        }
    })
    .map_err(|e| e.to_string())
}

/// Hide: until he stops working; the menu bar item brings it back
#[tauri::command]
pub async fn widget_hide(app: AppHandle) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let ui = handle.state::<Mutex<Ui>>();
        let mut ui = ui.lock().unwrap();
        ui.hidden = true;
        refresh(&handle, &mut ui);
    })
    .map_err(|e| e.to_string())
}

/// Timothy as a menu bar template image: a ball with his eye cut out
fn ball() -> Image<'static> {
    const SIZE: u32 = 36;
    let mut rgba = Vec::with_capacity((SIZE * SIZE * 4) as usize);
    let cover = |r: f64, cx: f64, cy: f64, x: f64, y: f64| (r - ((x - cx).powi(2) + (y - cy).powi(2)).sqrt() + 0.5).clamp(0.0, 1.0);
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
            let alpha = cover(14.0, 18.0, 18.0, fx, fy) * (1.0 - cover(3.6, 18.0, 19.5, fx, fy));
            rgba.extend_from_slice(&[0, 0, 0, (alpha * 255.0).round() as u8]);
        }
    }
    Image::new_owned(rgba, SIZE, SIZE)
}
