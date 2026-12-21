use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tokio::sync::watch;

mod presence;

// The engine prints this, then JSON with its port, once it listens (engine/src/main.ts).
const READY_PREFIX: &str = "HEYTIMOTHY_ENGINE_READY ";
const READY_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
enum EngineStatus {
    Starting,
    Ready { url: String, token: String },
    Failed { reason: String },
}

struct Engine {
    status: watch::Receiver<EngineStatus>,
    child: Mutex<Option<CommandChild>>,
}

fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("no randomness from the OS");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Where the UI reaches the engine. Waits while it starts; the UI calls this once at boot.
#[tauri::command]
async fn engine_info(engine: tauri::State<'_, Engine>) -> Result<EngineStatus, String> {
    let mut status = engine.status.clone();
    let waited = tokio::time::timeout(READY_TIMEOUT, status.wait_for(|s| !matches!(s, EngineStatus::Starting))).await;
    match waited {
        Ok(Ok(s)) => Ok(s.clone()),
        Ok(Err(_)) => Err("the engine stopped before it was ready".into()),
        Err(_) => Ok(EngineStatus::Failed { reason: "the engine did not start within 15 seconds".into() }),
    }
}

fn start_engine(app: &tauri::AppHandle) -> Engine {
    let (tx, rx) = watch::channel(EngineStatus::Starting);
    let token = new_token();

    let spawned = app
        .shell()
        .sidecar("engine")
        .map(|cmd| cmd.env("HEYTIMOTHY_TOKEN", &token).env("HEYTIMOTHY_SIDECAR", "1"))
        .and_then(|cmd| cmd.spawn());

    let (mut events, child) = match spawned {
        Ok(pair) => pair,
        Err(e) => {
            let _ = tx.send(EngineStatus::Failed { reason: format!("could not start the engine: {e}") });
            return Engine { status: rx, child: Mutex::new(None) };
        }
    };

    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(line) => {
                    let line = String::from_utf8_lossy(&line);
                    match line.trim().strip_prefix(READY_PREFIX) {
                        Some(rest) => {
                            let port = serde_json::from_str::<serde_json::Value>(rest)
                                .ok()
                                .and_then(|v| v.get("port").and_then(|p| p.as_u64()));
                            let status = match port {
                                Some(port) => EngineStatus::Ready { url: format!("http://127.0.0.1:{port}"), token: token.clone() },
                                None => EngineStatus::Failed { reason: format!("the engine sent an unreadable ready line: {rest}") },
                            };
                            let _ = tx.send(status);
                        }
                        None => println!("[engine] {line}"),
                    }
                }
                CommandEvent::Stderr(line) => eprintln!("[engine] {}", String::from_utf8_lossy(&line)),
                CommandEvent::Terminated(payload) => {
                    let _ = tx.send(EngineStatus::Failed { reason: format!("the engine exited (code {:?})", payload.code) });
                }
                _ => {}
            }
        }
    });

    Engine { status: rx, child: Mutex::new(Some(child)) }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let engine = start_engine(app.handle());
            let status = engine.status.clone();
            app.manage(engine);
            app.manage(Mutex::new(presence::Ui::default()));
            presence::watch_engine(app.handle().clone(), status);
            Ok(())
        })
        // Closing the main window hides it: Timothy goes on, with the widget and the menu bar item
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![engine_info, presence::widget_fit, presence::widget_hide])
        .build(tauri::generate_context!())
        .expect("error while building the app")
        .run(|app, event| match event {
            RunEvent::Exit => {
                if let Some(child) = app.state::<Engine>().child.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
            // The Dock icon brings the main window back
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => presence::open_main(app),
            _ => {}
        });
}
