use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::input_bridge::{self, FillResult};
use crate::runtime_bridge::{RuntimeBridge, RuntimeError};

#[tauri::command]
pub fn bootstrap() -> Value {
    json!({
        "name": "ProxyTalk",
        "version": env!("CARGO_PKG_VERSION"),
        "displayVersion": format!("V{}", env!("CARGO_PKG_VERSION")),
        "platform": std::env::consts::OS,
    })
}

#[tauri::command]
pub async fn runtime_request(
    bridge: State<'_, RuntimeBridge>,
    body: Value,
) -> Result<Value, RuntimeError> {
    bridge.request(body).await
}

#[tauri::command]
pub async fn prepare_update(bridge: State<'_, RuntimeBridge>) -> Result<Value, RuntimeError> {
    let snapshot = bridge.request(json!({"kind": "app.snapshot"})).await?;
    let runtime = snapshot.get("runtime").cloned().unwrap_or(Value::Null);
    let active = runtime
        .get("activeGenerations")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let queued = runtime
        .get("queuedGenerations")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    if active > 0 || queued > 0 {
        return Err(RuntimeError {
            code: "RUNTIME_BUSY".to_string(),
            message: "草稿仍在生成，请完成后再安装更新。".to_string(),
            retryable: true,
            details: Some(json!({"activeGenerations": active, "queuedGenerations": queued})),
        });
    }
    let stopped = bridge.request(json!({"kind": "runtime.stop"})).await?;
    bridge.shutdown();
    Ok(stopped)
}

#[tauri::command]
pub async fn fill_wechat_input(chat_title: String, text: String) -> Result<FillResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        input_bridge::fill_wechat_input(&chat_title, &text)
    })
    .await
    .map_err(|_| "Windows UI Automation 任务异常终止。".to_string())?
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn window_toggle_maximize(window: WebviewWindow) -> Result<(), String> {
    let is_maximized = window.is_maximized().map_err(|error| error.to_string())?;
    if is_maximized {
        window.unmaximize()
    } else {
        window.maximize()
    }
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn window_close(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(|error| error.to_string())
}
