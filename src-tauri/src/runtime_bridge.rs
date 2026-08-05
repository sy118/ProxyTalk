use crossbeam_channel::{bounded, Sender};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const PROTOCOL_VERSION: u32 = 1;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeError {
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl RuntimeError {
    fn unavailable(message: &str) -> Self {
        Self {
            code: "RUNTIME_UNAVAILABLE".to_string(),
            message: message.to_string(),
            retryable: true,
            details: None,
        }
    }
}

#[derive(Clone)]
pub struct RuntimeBridge {
    inner: Arc<Inner>,
}

struct Inner {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    pending: Arc<Mutex<HashMap<String, Sender<Result<Value, RuntimeError>>>>>,
    next_id: AtomicU64,
    stopping: AtomicBool,
}

impl RuntimeBridge {
    pub fn start(app: AppHandle) -> Result<Self, String> {
        let mut command = worker_command()?;
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1");
        #[cfg(windows)]
        apply_no_window(&mut command);
        let mut child = command
            .spawn()
            .map_err(|error| format!("无法启动 ProxyTalk 回复运行时：{error}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "回复运行时没有标准输入".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "回复运行时没有标准输出".to_string())?;
        let pending: Arc<Mutex<HashMap<String, Sender<Result<Value, RuntimeError>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let output_pending = pending.clone();
        thread::Builder::new()
            .name("proxytalk-runtime-output".to_string())
            .spawn(move || read_output(stdout, app, output_pending))
            .map_err(|error| format!("无法启动回复运行时输出线程：{error}"))?;
        Ok(Self {
            inner: Arc::new(Inner {
                stdin: Mutex::new(Some(stdin)),
                child: Mutex::new(Some(child)),
                pending,
                next_id: AtomicU64::new(1),
                stopping: AtomicBool::new(false),
            }),
        })
    }

    pub async fn request(&self, body: Value) -> Result<Value, RuntimeError> {
        if self.inner.stopping.load(Ordering::Acquire) {
            return Err(RuntimeError::unavailable("回复运行时正在停止"));
        }
        let id = self
            .inner
            .next_id
            .fetch_add(1, Ordering::Relaxed)
            .to_string();
        let envelope = json!({
            "id": id,
            "protocolVersion": PROTOCOL_VERSION,
            "body": body,
        });
        let (sender, receiver) = bounded(1);
        self.inner
            .pending
            .lock()
            .map_err(|_| RuntimeError::unavailable("回复运行时请求表不可用"))?
            .insert(id.clone(), sender);
        let write_result = (|| {
            let mut guard = self
                .inner
                .stdin
                .lock()
                .map_err(|_| RuntimeError::unavailable("回复运行时输入锁不可用"))?;
            let stdin = guard
                .as_mut()
                .ok_or_else(|| RuntimeError::unavailable("回复运行时连接已经关闭"))?;
            serde_json::to_writer(&mut *stdin, &envelope)
                .map_err(|_| RuntimeError::unavailable("无法编码回复运行时请求"))?;
            stdin
                .write_all(b"\n")
                .and_then(|_| stdin.flush())
                .map_err(|_| RuntimeError::unavailable("无法写入回复运行时"))
        })();
        if let Err(error) = write_result {
            if let Ok(mut pending) = self.inner.pending.lock() {
                pending.remove(&id);
            }
            return Err(error);
        }
        let result = tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv_timeout(REQUEST_TIMEOUT)
                .unwrap_or_else(|_| Err(RuntimeError::unavailable("等待回复运行时响应超时")))
        })
        .await
        .map_err(|_| RuntimeError::unavailable("回复运行时等待任务异常终止"))?;
        if let Ok(mut pending) = self.inner.pending.lock() {
            pending.remove(&id);
        }
        result
    }

    pub fn shutdown(&self) {
        if self.inner.stopping.swap(true, Ordering::AcqRel) {
            return;
        }
        if let Ok(mut stdin) = self.inner.stdin.lock() {
            stdin.take();
        }
        if let Ok(mut child) = self.inner.child.lock() {
            if let Some(mut child) = child.take() {
                let deadline = Instant::now() + Duration::from_secs(5);
                let exited = loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break true,
                        Ok(None) if Instant::now() < deadline => {
                            thread::sleep(Duration::from_millis(50));
                        }
                        _ => break false,
                    }
                };
                if !exited {
                    let _ = child.kill();
                }
                let _ = child.wait();
            }
        }
        fail_pending(
            &self.inner.pending,
            RuntimeError::unavailable("回复运行时已经停止"),
        );
    }
}

fn read_output(
    stdout: impl std::io::Read,
    app: AppHandle,
    pending: Arc<Mutex<HashMap<String, Sender<Result<Value, RuntimeError>>>>>,
) {
    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if value.get("type").and_then(Value::as_str) == Some("event") {
            let _ = app.emit("proxytalk-runtime-event", value);
            continue;
        }
        let Some(id) = value.get("id").and_then(Value::as_str) else {
            continue;
        };
        let sender = pending.lock().ok().and_then(|mut values| values.remove(id));
        if let Some(sender) = sender {
            let result = if value.get("ok").and_then(Value::as_bool) == Some(true) {
                Ok(value.get("data").cloned().unwrap_or(Value::Null))
            } else {
                let error = value
                    .get("error")
                    .cloned()
                    .and_then(|item| serde_json::from_value(item).ok())
                    .unwrap_or_else(|| RuntimeError::unavailable("回复运行时返回未知错误"));
                Err(error)
            };
            let _ = sender.send(result);
        }
    }
    fail_pending(&pending, RuntimeError::unavailable("回复运行时连接已断开"));
    let _ = app.emit(
        "proxytalk-runtime-event",
        json!({
            "type": "event",
            "event": {
                "kind": "runtime.error",
                "scope": "bridge",
                "code": "RUNTIME_DISCONNECTED",
                "message": "回复运行时连接已断开，请重启 ProxyTalk。",
                "retryable": true
            }
        }),
    );
}

fn fail_pending(
    pending: &Arc<Mutex<HashMap<String, Sender<Result<Value, RuntimeError>>>>>,
    error: RuntimeError,
) {
    if let Ok(mut values) = pending.lock() {
        for (_, sender) in values.drain() {
            let _ = sender.send(Err(error.clone()));
        }
    }
}

fn worker_command() -> Result<Command, String> {
    if let Some(directory) = std::env::current_exe()
        .ok()
        .and_then(|executable| executable.parent().map(Path::to_path_buf))
    {
        let bundled = directory.join(worker_name());
        if bundled.is_file() {
            let mut command = Command::new(bundled);
            command.arg("--runtime");
            return Ok(command);
        }
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or_else(|| "无法定位项目目录".to_string())?
        .to_path_buf();
    let venv_python = root.join(".venv").join("Scripts").join("python.exe");
    let python = if venv_python.is_file() {
        venv_python
    } else {
        PathBuf::from("python")
    };
    let mut command = Command::new(python);
    command
        .arg(root.join("worker").join("main.py"))
        .arg("--runtime");
    command.current_dir(root);
    Ok(command)
}

#[cfg(windows)]
fn worker_name() -> &'static str {
    "proxytalk-worker.exe"
}

#[cfg(not(windows))]
fn worker_name() -> &'static str {
    "proxytalk-worker"
}

#[cfg(windows)]
fn apply_no_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}
