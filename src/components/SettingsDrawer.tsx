import { open } from "@tauri-apps/plugin-dialog";
import { Activity, Bot, Check, ChevronRight, Database, FolderSearch, KeyRound, Network, Plus, RefreshCw, Save, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { toast } from "sonner";
import type { AppSnapshot, McpServer, ProviderProfile, Settings, WechatStatus } from "../types";
import type { UpdateState } from "../lib/updater";
import { Badge, Button, Drawer, Field, Input, Textarea } from "./ui";

type Tab = "wechat" | "models" | "mcp" | "runtime" | "update";

const newProvider = (): ProviderProfile => ({ id: crypto.randomUUID(), name: "", kind: "openai_compatible", baseUrl: "https://api.openai.com/v1", model: "", temperature: 0.3, maxOutputTokens: 1200, supportsVision: true, secretRef: "", hasSecret: false });
const newMcp = (): McpServer => ({ id: crypto.randomUUID(), name: "", transport: "stdio", command: "", args: [], secretRef: "", hasSecret: false, catalog: [], lastError: "", enabled: true });

export function SettingsDrawer({ open: shown, snapshot, updateState, busy, onClose, onSelectWechat, onUnlockWechat, onDetectWechat, onSaveImageKey, onScanImageKey, onSaveProvider, onTestProvider, onSaveMcp, onTestMcp, onSaveSettings, onCheckUpdate, onInstallUpdate }: {
  open: boolean;
  snapshot?: AppSnapshot;
  updateState: UpdateState;
  busy: string;
  onClose: () => void;
  onSelectWechat: (path: string) => Promise<void>;
  onUnlockWechat: (path: string) => Promise<void>;
  onDetectWechat: () => Promise<void>;
  onSaveImageKey: (imageKey: string) => Promise<void>;
  onScanImageKey: () => Promise<void>;
  onSaveProvider: (provider: ProviderProfile, apiKey: string) => Promise<void>;
  onTestProvider: (id: string) => Promise<void>;
  onSaveMcp: (server: McpServer, secrets: Record<string, unknown>) => Promise<void>;
  onTestMcp: (id: string) => Promise<void>;
  onSaveSettings: (settings: Settings) => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>("wechat");
  const [provider, setProvider] = useState<ProviderProfile>(newProvider());
  const [apiKey, setApiKey] = useState("");
  const [mcp, setMcp] = useState<McpServer>(newMcp());
  const [mcpSecret, setMcpSecret] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => { if (snapshot) setSettings(structuredClone(snapshot.settings)); }, [snapshot?.settings]);
  if (!snapshot || !settings) return <Drawer open={shown} title="全局设置" onClose={onClose}><div className="picker-loading">正在读取本机配置…</div></Drawer>;
  const chooseWechat = async () => {
    try {
      const result = await open({ directory: true, multiple: false, title: "选择微信 db_storage 目录" });
      if (typeof result === "string") await onSelectWechat(result);
    } catch {
      toast.error("无法打开微信数据目录选择器。");
    }
  };
  const setProviderField = <K extends keyof ProviderProfile>(key: K, value: ProviderProfile[K]) => setProvider((current) => ({ ...current, [key]: value }));
  const setMcpField = <K extends keyof McpServer>(key: K, value: McpServer[K]) => setMcp((current) => ({ ...current, [key]: value }));
  return <Drawer open={shown} title="设置与连接" eyebrow="LOCAL CONTROL ROOM" onClose={onClose} wide>
    <div className="settings-layout">
      <nav className="settings-nav">{([
        ["wechat", Database, "微信数据"], ["models", Bot, "模型"], ["mcp", Network, "MCP"], ["runtime", Activity, "运行偏好"], ["update", RefreshCw, "应用更新"],
      ] as const).map(([id, Icon, label]) => <button key={id} className={clsx(tab === id && "active")} onClick={() => setTab(id)}><Icon size={17} /><span>{label}</span><ChevronRight size={14} /></button>)}</nav>
      <div className="settings-content">
        {tab === "wechat" && <WechatSettings status={snapshot.wechat} busy={busy} onChoose={chooseWechat} onSelect={onSelectWechat} onUnlock={onUnlockWechat} onDetect={onDetectWechat} onSaveImageKey={onSaveImageKey} onScanImageKey={onScanImageKey} />}
        {tab === "models" && <div className="settings-page"><header><span className="eyebrow">MODEL PROFILES</span><h3>模型连接</h3><p>API Key 只以 Windows DPAPI 密文保存在当前电脑。</p></header><div className="profile-strip">{snapshot.providers.map((item) => <button key={item.id} className={clsx(provider.id === item.id && "active")} onClick={() => { setProvider(structuredClone(item)); setApiKey(""); }}><Bot size={16} /><span>{item.name}</span><small>{item.model}</small></button>)}<button onClick={() => { setProvider(newProvider()); setApiKey(""); }}><Plus size={16} /><span>新配置</span></button></div><div className="settings-card"><div className="form-grid two"><Field label="配置名称"><Input value={provider.name} onChange={(event) => setProviderField("name", event.target.value)} placeholder="例如：OpenAI" /></Field><Field label="协议"><select className="select" value={provider.kind} onChange={(event) => setProviderField("kind", event.target.value as ProviderProfile["kind"])}><option value="openai_compatible">OpenAI-compatible</option><option value="anthropic">Anthropic</option></select></Field><Field label="Base URL"><Input value={provider.baseUrl} onChange={(event) => setProviderField("baseUrl", event.target.value)} /></Field><Field label="模型名称"><Input value={provider.model} onChange={(event) => setProviderField("model", event.target.value)} placeholder="gpt-5.2 / claude-…" /></Field><Field label="API Key" hint={provider.hasSecret ? "留空保留当前密钥" : "本机模型可留空"}><Input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={provider.hasSecret ? "••••••••（已保存）" : "sk-…"} /></Field><Field label="温度"><Input type="number" min="0" max="2" step="0.1" value={provider.temperature} onChange={(event) => setProviderField("temperature", Number(event.target.value))} /></Field></div><label className="switch-row"><input type="checkbox" checked={provider.supportsVision} onChange={(event) => setProviderField("supportsVision", event.target.checked)} /><span><strong>模型支持图片输入</strong><small>关闭时，ProxyTalk 会先尝试 Windows 本地 OCR，再把文字加入上下文。</small></span></label><div className="card-actions"><Button variant="quiet" disabled={!snapshot.providers.some((item) => item.id === provider.id) || busy === `provider-test:${provider.id}`} onClick={() => void onTestProvider(provider.id)}><Activity size={15} />测试连接</Button><Button disabled={!provider.name || !provider.model || !provider.baseUrl} onClick={() => void onSaveProvider(provider, apiKey)}><Save size={15} />保存模型</Button></div></div></div>}
        {tab === "mcp" && <div className="settings-page"><header><span className="eyebrow">TOOL CONNECTIONS</span><h3>MCP 服务</h3><p>只读工具可在生成时自动调用；其他工具每次都要确认。</p></header><div className="profile-strip">{snapshot.mcpServers.map((item) => <button key={item.id} className={clsx(mcp.id === item.id && "active")} onClick={() => { setMcp(structuredClone(item)); setMcpSecret(""); }}><Network size={16} /><span>{item.name}</span><small>{item.catalog.length} tools</small></button>)}<button onClick={() => { setMcp(newMcp()); setMcpSecret(""); }}><Plus size={16} /><span>新服务</span></button></div><div className="settings-card"><div className="form-grid two"><Field label="服务名称"><Input value={mcp.name} onChange={(event) => setMcpField("name", event.target.value)} /></Field><Field label="传输"><select className="select" value={mcp.transport} onChange={(event) => setMcpField("transport", event.target.value as McpServer["transport"])}><option value="stdio">stdio</option><option value="http">Streamable HTTP</option></select></Field>{mcp.transport === "stdio" ? <><Field label="启动命令"><Input value={mcp.command ?? ""} onChange={(event) => setMcpField("command", event.target.value)} placeholder="uvx / npx / 可执行文件" /></Field><Field label="参数" hint="每行一个参数"><Textarea rows={3} value={(mcp.args ?? []).join("\n")} onChange={(event) => setMcpField("args", event.target.value.split(/\r?\n/).filter((item) => item.length > 0))} /></Field><Field label="环境变量 JSON" hint={mcp.hasSecret ? "留空保留当前密文" : "例如：{\"TOKEN\":\"…\"}"}><Input type="password" value={mcpSecret} onChange={(event) => setMcpSecret(event.target.value)} /></Field></> : <><Field label="MCP URL"><Input value={mcp.url ?? ""} onChange={(event) => setMcpField("url", event.target.value)} /></Field><Field label="Headers JSON" hint={mcp.hasSecret ? "留空保留当前密文" : "例如：{\"Authorization\":\"Bearer …\"}"}><Input type="password" value={mcpSecret} onChange={(event) => setMcpSecret(event.target.value)} /></Field></>}</div>{mcp.lastError && <div className="inline-warning">{mcp.lastError}</div>}<div className="tool-catalog">{mcp.catalog.map((tool) => <span key={tool.name}>{tool.title}<Badge tone={tool.readOnly ? "good" : "warn"}>{tool.readOnly ? "只读" : "需确认"}</Badge></span>)}</div><div className="card-actions"><Button variant="quiet" disabled={!snapshot.mcpServers.some((item) => item.id === mcp.id)} onClick={() => void onTestMcp(mcp.id)}><Activity size={15} />连接并发现工具</Button><Button disabled={!mcp.name || (mcp.transport === "stdio" ? !mcp.command : !mcp.url)} onClick={() => { const parsed = parseSecretJson(mcpSecret); if (!parsed) return; void onSaveMcp(mcp, mcp.transport === "stdio" ? { env: parsed } : { headers: parsed }); }}><Save size={15} />保存 MCP</Button></div></div></div>}
        {tab === "runtime" && <div className="settings-page">
          <header><span className="eyebrow">RUNTIME LIMITS</span><h3>监听与上下文</h3><p>这些设置只影响本机轮询和发送给模型的近期上下文。</p></header>
          <div className="settings-card">
            <div className="form-grid two">
              <Field label="轮询间隔（秒）"><Input type="number" min="1" max="30" value={settings.pollIntervalSeconds} onChange={(event) => setSettings({ ...settings, pollIntervalSeconds: Number(event.target.value) })} /></Field>
              <Field label="近期消息条数"><Input type="number" min="10" max="500" value={settings.contextMessageLimit} onChange={(event) => setSettings({ ...settings, contextMessageLimit: Number(event.target.value) })} /></Field>
              <Field label="上下文字数上限"><Input type="number" min="4000" max="100000" step="1000" value={settings.contextCharacterLimit} onChange={(event) => setSettings({ ...settings, contextCharacterLimit: Number(event.target.value) })} /></Field>
              <Field label="额外图片搜索目录" hint="可选，每行一个目录；通常无需配置。" className="span-two"><Textarea rows={3} value={settings.imageSearchRoots.join("\n")} onChange={(event) => setSettings({ ...settings, imageSearchRoots: event.target.value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) })} /></Field>
            </div>
            <label className="switch-row"><input type="checkbox" checked={settings.voiceTranscription} onChange={(event) => setSettings({ ...settings, voiceTranscription: event.target.checked })} /><span><strong>启用本地语音转录</strong><small>语音先在本机解码为 WAV，再调用指定命令；标准输出作为转录文本，不会上传云端。</small></span></label>
            {settings.voiceTranscription && <div className="form-grid two">
              <Field label="本地转录命令"><Input value={settings.voiceCommand} onChange={(event) => setSettings({ ...settings, voiceCommand: event.target.value })} placeholder="whisper-cli.exe" /></Field>
              <Field label="本地模型路径"><Input value={settings.voiceModelPath} onChange={(event) => setSettings({ ...settings, voiceModelPath: event.target.value })} /></Field>
              <Field label="参数模板（每行一个参数）" hint="可使用 {input} 和 {model}；命令需将纯文本写到标准输出。" className="span-two"><Textarea rows={4} value={settings.voiceArguments.join("\n")} onChange={(event) => setSettings({ ...settings, voiceArguments: event.target.value.split(/\r?\n/).filter((item) => item.length > 0) })} placeholder={'-m\n{model}\n-f\n{input}'} /></Field>
            </div>}
            <div className="card-actions"><Button onClick={() => void onSaveSettings(settings)}><Save size={15} />保存运行偏好</Button></div>
          </div>
        </div>}
        {tab === "update" && <div className="settings-page"><header><span className="eyebrow">SIGNED RELEASES</span><h3>应用更新</h3><p>只接受 Tauri 签名验证通过的公开 GitHub Release。</p></header><div className="update-card"><div className="update-seal"><ShieldCheck size={30} /></div><div><strong>{updateState.status === "available" ? `发现 ${updateState.version}` : updateState.status === "downloading" ? `正在下载 ${updateState.version}` : updateState.status === "ready" ? "更新已就绪" : "已启用安全更新"}</strong><p>{updateState.notes || updateState.error || "启动后静默检查；安装前始终由你确认。"}</p>{updateState.status === "downloading" && <div className="progress"><i style={{ width: `${updateState.progress}%` }} /></div>}</div></div><div className="card-actions"><Button variant="quiet" onClick={() => void onCheckUpdate()}><RefreshCw size={15} />检查更新</Button>{updateState.status === "available" && <Button onClick={() => void onInstallUpdate()}><Sparkles size={15} />安装 {updateState.version}</Button>}</div></div>}
      </div>
    </div>
  </Drawer>;
}

function parseSecretJson(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // A single generic message avoids reflecting secret input into diagnostics.
  }
  toast.error("MCP 凭据必须是有效的 JSON 对象");
  return null;
}

function WechatSettings({ status, busy, onChoose, onSelect, onUnlock, onDetect, onSaveImageKey, onScanImageKey }: {
  status: WechatStatus;
  busy: string;
  onChoose: () => Promise<void>;
  onSelect: (path: string) => Promise<void>;
  onUnlock: (path: string) => Promise<void>;
  onDetect: () => Promise<void>;
  onSaveImageKey: (imageKey: string) => Promise<void>;
  onScanImageKey: () => Promise<void>;
}) {
  const [imageKey, setImageKey] = useState("");
  const readyTone = status.ready ? "good" : status.running ? "warn" : "danger";
  return <div className="settings-page">
    <header><span className="eyebrow">LOCAL WECHAT SOURCE</span><h3>微信数据</h3><p>原始数据库只读；密钥扫描需要微信正在运行，某些机器需管理员权限。</p></header>
    <div className="wechat-health">
      <div className={clsx("health-orbit", status.ready && "health-ready")}><Database size={27} /></div>
      <div><strong>{status.ready ? "微信数据源已就绪" : status.running ? "检测到微信，等待解锁数据库" : "未检测到正在运行的微信"}</strong><span>{status.coveredDatabaseCount} / {status.databaseCount} 个数据库已有可验证密钥</span></div>
      <Badge tone={readyTone}>{status.ready ? "READY" : status.running ? "LOCKED" : "OFFLINE"}</Badge>
    </div>
    <div className="account-list">
      {status.accounts.map((account) => <button key={account.dbDir} className={clsx(account.selected && "active")} onClick={() => void onSelect(account.dbDir)}><span><strong>{account.accountId}</strong><small title={account.dbDir}>{account.dbDir}</small></span>{account.selected && <Check size={17} />}</button>)}
      {!status.accounts.length && <div className="inline-warning">没有自动发现 `xwechat_files/*/db_storage`，可以手动选择。</div>}
    </div>
    <div className="card-actions">
      <Button variant="quiet" onClick={() => void onChoose()}><FolderSearch size={15} />选择目录</Button>
      <Button variant="quiet" onClick={() => void onDetect()}><RefreshCw size={15} />重新检测</Button>
      <Button disabled={!status.configuredDbDir || busy === "wechat-unlock"} onClick={() => void onUnlock(status.configuredDbDir)}><KeyRound size={15} />{busy === "wechat-unlock" ? "正在扫描…" : "扫描并验证数据库密钥"}</Button>
    </div>
    <div className="settings-card compact-card">
      <div className="image-key-heading">
        <div><strong>V2 图片 XOR + AES 密钥</strong><small>{status.imageKeyVerified ? "已用本机 V2 图片验证并通过 DPAPI 保存。" : status.imageKeyConfigured ? "检测到旧版未验证密钥，建议重新自动扫描。" : "用于解密并直接显示新版微信图片。"}</small></div>
        <Badge tone={status.imageKeyVerified ? "good" : status.imageKeyConfigured ? "warn" : "neutral"}>{status.imageKeyVerified ? "VERIFIED" : status.imageKeyConfigured ? "LEGACY" : "MISSING"}</Badge>
      </div>
      <div className="card-actions image-key-actions">
        <Button disabled={!status.configuredDbDir || busy === "wechat-image-scan"} onClick={() => void onScanImageKey().catch(() => undefined)}><RefreshCw className={busy === "wechat-image-scan" ? "spin" : undefined} size={15} />{busy === "wechat-image-scan" ? "正在验证图片…" : "自动扫描图片密钥"}</Button>
      </div>
      <Field label="手动 AES Key" hint="可选。输入 16 个 ASCII 字符后，仍会用本机 V2 图片推断 XOR 并验真；不会盲目保存。"><Input type="password" value={imageKey} onChange={(event) => setImageKey(event.target.value)} placeholder={status.imageKeyConfigured ? "••••••••（已保存）" : "16 字符 Key"} /></Field>
      <div className="card-actions">
        <Button variant="quiet" disabled={(!status.imageKeyConfigured && !imageKey) || (Boolean(imageKey) && imageKey.length !== 16)} onClick={() => void onSaveImageKey(imageKey).then(() => setImageKey("")).catch(() => undefined)}><Save size={15} />{imageKey ? "验证并保存" : status.imageKeyConfigured ? "清除图片密钥" : "验证并保存"}</Button>
      </div>
      <div className="inline-warning">扫描前请保持微信运行，并在微信里打开几张普通图片。ProxyTalk 只保存通过真实图片验证的密钥对。</div>
    </div>
    <div className="privacy-note"><ShieldCheck size={17} /><span>密钥不会写入 SQLite、日志或导出文件，仅保存为当前 Windows 用户可解密的 DPAPI 密文。</span></div>
  </div>;
}
