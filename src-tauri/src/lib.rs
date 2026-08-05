mod commands;
mod input_bridge;
mod runtime_bridge;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;
            let bridge = runtime_bridge::RuntimeBridge::start(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(bridge);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::runtime_request,
            commands::prepare_update,
            commands::fill_wechat_input,
            commands::window_minimize,
            commands::window_toggle_maximize,
            commands::window_close,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ProxyTalk");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(bridge) = app_handle.try_state::<runtime_bridge::RuntimeBridge>() {
                bridge.shutdown();
            }
        }
    });
}
