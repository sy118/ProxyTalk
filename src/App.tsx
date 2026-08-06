import { open } from "@tauri-apps/plugin-dialog";
import { DownloadCloud, LoaderCircle, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ConversationPane } from "./components/ConversationPane";
import { DraftPanel } from "./components/DraftPanel";
import { ExportDialog } from "./components/ExportDialog";
import { ProjectDrawer } from "./components/ProjectDrawer";
import { ProjectRail } from "./components/ProjectRail";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { TitleBar } from "./components/TitleBar";
import { Button, IconButton } from "./components/ui";
import { bootstrap, fillWechatInput, normalizeFailure, onRuntimeEvent, runtimeRequest } from "./lib/bridge";
import { appendMessage, mergeMessages } from "./lib/state";
import { checkForUpdate, installUpdate, type UpdateState } from "./lib/updater";
import type { Update } from "@tauri-apps/plugin-updater";
import type { AppSnapshot, Chat, ChatMessage, Draft, ImagePreview, McpServer, Project, ProviderProfile, RuntimeEventEnvelope, RuntimeStatus, Settings, ToolTrace, WechatStatus } from "./types";

const initialUpdate: UpdateState = { status: "idle", version: "", notes: "", progress: 0, error: "" };

export default function App() {
  const [version, setVersion] = useState("V0.0.3");
  const [snapshot, setSnapshot] = useState<AppSnapshot>();
  const [selectedId, setSelectedId] = useState("");
  const [messageCache, setMessageCache] = useState<Record<string, ChatMessage[]>>({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [projectDrawer, setProjectDrawer] = useState<"new" | "edit" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [fatalError, setFatalError] = useState("");
  const [updateState, setUpdateState] = useState<UpdateState>(initialUpdate);
  const updateRef = useRef<Update | null>(null);
  const selectedRef = useRef("");
  const runtimeMessageIds = useRef(new Set<string>());
  const loadedMessageProjects = useRef(new Set<string>());
  const imagePreviewCache = useRef(new Map<string, Promise<ImagePreview>>());

  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);

  const refresh = useCallback(async () => {
    const value = await runtimeRequest<AppSnapshot>({ kind: "app.snapshot" });
    setSnapshot(value);
    setSelectedId((current) => current || value.projects[0]?.id || "");
    return value;
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    Promise.all([bootstrap(), refresh()])
      .then(([info]) => { if (active) setVersion(info.displayVersion); })
      .catch((error) => { if (active) setFatalError(normalizeFailure(error).message); });
    onRuntimeEvent((envelope) => handleRuntimeEvent(envelope, setSnapshot, setMessageCache, setUnreadCounts, selectedRef, runtimeMessageIds))
      .then((stop) => { if (active) unlisten = stop; else stop(); })
      .catch((error) => {
        if (!active) return;
        const failure = normalizeFailure(error);
        setFatalError(failure.message);
        toast.error("无法订阅本地运行时事件", { description: failure.message, duration: 7000 });
      });
    const timer = window.setTimeout(() => {
      void checkForUpdate().then(({ update, state }) => { if (!active) return; updateRef.current = update; setUpdateState(state); });
    }, 4500);
    return () => { active = false; window.clearTimeout(timer); unlisten?.(); };
  }, [refresh]);

  useEffect(() => {
    if (!selectedId || loadedMessageProjects.current.has(selectedId)) return;
    let active = true;
    setLoadingMessages(true);
    runtimeRequest<{ messages: ChatMessage[] }>({ kind: "messages.list", projectId: selectedId, limit: 200 })
      .then(({ messages }) => {
        loadedMessageProjects.current.add(selectedId);
        for (const message of messages) rememberMessageId(runtimeMessageIds.current, message.id);
        setMessageCache((current) => ({
          ...current,
          [selectedId]: mergeMessages(messages, current[selectedId] ?? []),
        }));
      })
      .catch(reportError)
      .finally(() => { if (active) setLoadingMessages(false); });
    return () => { active = false; };
  }, [selectedId]);

  useEffect(() => {
    if (snapshot && selectedId && !snapshot.projects.some((project) => project.id === selectedId)) {
      const fallback = snapshot.projects[0]?.id ?? "";
      selectedRef.current = fallback;
      setSelectedId(fallback);
    }
  }, [snapshot, selectedId]);

  const selected = useMemo(() => snapshot?.projects.find((project) => project.id === selectedId), [snapshot, selectedId]);
  const selectedDraft = selectedId ? snapshot?.drafts[selectedId] : undefined;
  const selectedMessages = selectedId ? (messageCache[selectedId] ?? []) : [];

  const selectProject = (id: string) => {
    selectedRef.current = id;
    setSelectedId(id);
    setUnreadCounts((current) => current[id] ? { ...current, [id]: 0 } : current);
  };

  const loadChats = async () => {
    setLoadingChats(true);
    setChats([]);
    try {
      const result = await runtimeRequest<{ chats: Chat[] }>({ kind: "chat.list" });
      setChats(result.chats);
    } catch (error) {
      reportError(error);
    } finally {
      setLoadingChats(false);
    }
  };

  const openNewProject = () => {
    setProjectDrawer("new");
    void loadChats();
  };

  const saveProject = async (project: Project) => {
    setBusy("project-save");
    try {
      const result = await runtimeRequest<{ project: Project }>({ kind: "project.save", project });
      setSnapshot((current) => current ? {
        ...current,
        projects: upsert(current.projects, result.project),
        drafts: { ...current.drafts, [result.project.id]: current.drafts[result.project.id] ?? emptyDraft(result.project.id) },
      } : current);
      selectProject(result.project.id);
      toast.success("聊天项目已保存");
    } catch (error) { reportError(error); throw error; } finally { setBusy(""); }
  };

  const deleteProject = async (id: string) => {
    if (!window.confirm("删除这个项目及 ProxyTalk 内保存的消息、游标和草稿？微信原始记录不会受影响。")) return;
    try {
      await runtimeRequest({ kind: "project.delete", projectId: id });
      setProjectDrawer(null);
      toast.success("项目已删除");
    } catch (error) { reportError(error); }
  };

  const toggleRuntime = async () => {
    if (!snapshot) return;
    try {
      const runtime = await runtimeRequest<RuntimeStatus>({ kind: snapshot.runtime.running ? "runtime.stop" : "runtime.start" });
      setSnapshot({ ...snapshot, runtime });
    } catch (error) { reportError(error); }
  };

  const queueDraft = async (kind: "draft.generate" | "draft.rewrite", style?: string) => {
    if (!selected) return;
    try {
      const result = await runtimeRequest<{ draft: Draft }>({ kind, projectId: selected.id, ...(style ? { style } : {}) });
      setDraftState(result.draft);
    } catch (error) { reportError(error); }
  };

  const setDraftState = (draft: Draft) => setSnapshot((current) => current ? { ...current, drafts: { ...current.drafts, [draft.projectId]: draft } } : current);

  const saveDraft = async (content: string) => {
    if (!selected) return;
    try {
      const result = await runtimeRequest<{ draft: Draft }>({ kind: "draft.update", projectId: selected.id, content });
      setDraftState(result.draft);
    } catch (error) { reportError(error); }
  };

  const copyDraft = async (content: string) => {
    try { await navigator.clipboard.writeText(content); toast.success("草稿已复制"); }
    catch { toast.error("无法写入剪贴板，请在草稿中手动全选复制。"); }
  };

  const fillDraft = async (content: string) => {
    if (!selected) return;
    toast.info("请在 8 秒内切回目标微信聊天，并点击空白输入框。", { duration: 8000 });
    try {
      await fillWechatInput(selected.chatTitle, content);
      toast.success("已填入微信输入框，等待你确认发送");
    } catch (error) {
      const failure = normalizeFailure(error);
      toast.warning(failure.message, { duration: 7000, action: { label: "复制草稿", onClick: () => void copyDraft(content) } });
    }
  };

  const approveTool = async (trace: ToolTrace) => {
    if (!selected) return;
    try {
      const result = await runtimeRequest<{ draft: Draft }>({ kind: "tool.approve", projectId: selected.id, serverId: trace.serverId, toolName: trace.toolName, arguments: trace.arguments ?? {} });
      setDraftState(result.draft);
    } catch (error) { reportError(error); }
  };

  const exportChat = async (projectId: string, startTime: number, endTime: number) => {
    let destination: string | string[] | null;
    try {
      destination = await open({ directory: true, multiple: false, title: "选择聊天记录导出目录" });
    } catch (error) {
      reportError(error);
      throw error;
    }
    if (typeof destination !== "string") return;
    setBusy("export");
    try {
      const result = await runtimeRequest<{ path: string; messageCount: number; mediaCount: number }>({ kind: "export.run", projectId, destination, startTime, endTime });
      toast.success(`已导出 ${result.messageCount} 条消息`, { description: result.path });
    } catch (error) { reportError(error); throw error; } finally { setBusy(""); }
  };

  const detectWechat = async () => {
    try {
      const wechat = await runtimeRequest<WechatStatus>({ kind: "wechat.detect" });
      setSnapshot((current) => current ? { ...current, wechat } : current);
    } catch (error) { reportError(error); }
  };

  const selectWechat = async (dbDir: string) => {
    try {
      const wechat = await runtimeRequest<WechatStatus>({ kind: "wechat.select", dbDir });
      setSnapshot((current) => current ? { ...current, wechat, settings: { ...current.settings, wechatDbDir: dbDir } } : current);
    } catch (error) { reportError(error); }
  };

  const unlockWechat = async (dbDir: string) => {
    setBusy("wechat-unlock");
    try {
      const wechat = await runtimeRequest<WechatStatus>({ kind: "wechat.unlock", dbDir });
      setSnapshot((current) => current ? { ...current, wechat } : current);
      toast.success("微信数据库密钥已验证并安全保存");
    } catch (error) { reportError(error); } finally { setBusy(""); }
  };

  const saveImageKey = async (imageKey: string) => {
    try {
      const result = await runtimeRequest<{ wechat: WechatStatus }>({ kind: "wechat.image_key.save", imageKey });
      setSnapshot((current) => current ? { ...current, wechat: result.wechat } : current);
      imagePreviewCache.current.clear();
      toast.success(imageKey ? "图片 AES Key 已安全保存" : "图片 AES Key 已清除");
    } catch (error) { reportError(error); throw error; }
  };

  const scanImageKey = async () => {
    setBusy("wechat-image-scan");
    try {
      const result = await runtimeRequest<{ wechat: WechatStatus }>({ kind: "wechat.image_key.scan" });
      setSnapshot((current) => current ? { ...current, wechat: result.wechat } : current);
      imagePreviewCache.current.clear();
      toast.success("V2 图片 XOR + AES 密钥已通过本机图片验证");
    } catch (error) { reportError(error); throw error; } finally { setBusy(""); }
  };

  const loadImage = useCallback((message: ChatMessage): Promise<ImagePreview> => {
    const cacheKey = `${message.projectId}:${message.id}`;
    const cached = imagePreviewCache.current.get(cacheKey);
    if (cached) return cached;
    const pending = runtimeRequest<ImagePreview>({
      kind: "media.image",
      projectId: message.projectId,
      messageId: message.id,
    }).catch((error) => {
      imagePreviewCache.current.delete(cacheKey);
      throw error;
    });
    if (imagePreviewCache.current.size >= 16) {
      const oldest = imagePreviewCache.current.keys().next().value;
      if (typeof oldest === "string") imagePreviewCache.current.delete(oldest);
    }
    imagePreviewCache.current.set(cacheKey, pending);
    return pending;
  }, []);

  const saveProvider = async (provider: ProviderProfile, apiKey: string) => {
    try {
      const result = await runtimeRequest<{ provider: ProviderProfile }>({ kind: "provider.save", provider, apiKey });
      setSnapshot((current) => current ? { ...current, providers: upsert(current.providers, result.provider) } : current);
      toast.success("模型配置已保存");
    } catch (error) { reportError(error); }
  };

  const testProvider = async (id: string) => {
    setBusy(`provider-test:${id}`);
    try { const result = await runtimeRequest<{ ok: boolean; sample: string }>({ kind: "provider.test", providerId: id }); toast.success("模型连接成功", { description: result.sample }); }
    catch (error) { reportError(error); } finally { setBusy(""); }
  };

  const saveMcp = async (server: McpServer, secrets: Record<string, unknown>) => {
    try {
      const body: Record<string, unknown> = { kind: "mcp.save", server };
      const hasValues = Object.values(secrets).some((value) => value && typeof value === "object" && Object.keys(value as object).length > 0);
      if (hasValues) body.secrets = secrets;
      const result = await runtimeRequest<{ server: McpServer }>(body);
      setSnapshot((current) => current ? { ...current, mcpServers: upsert(current.mcpServers, result.server) } : current);
      toast.success("MCP 配置已保存");
    } catch (error) { reportError(error); }
  };

  const testMcp = async (id: string) => {
    setBusy(`mcp-test:${id}`);
    try {
      const result = await runtimeRequest<{ server: McpServer }>({ kind: "mcp.test", serverId: id });
      setSnapshot((current) => current ? { ...current, mcpServers: upsert(current.mcpServers, result.server) } : current);
      toast.success(`发现 ${result.server.catalog.length} 个 MCP 工具`);
    } catch (error) { reportError(error); } finally { setBusy(""); }
  };

  const saveSettings = async (settings: Settings) => {
    try {
      const result = await runtimeRequest<{ settings: Settings }>({ kind: "settings.save", settings });
      setSnapshot((current) => current ? { ...current, settings: result.settings } : current);
      toast.success("运行偏好已保存");
    } catch (error) { reportError(error); }
  };

  const checkUpdate = async () => {
    setUpdateState((state) => ({ ...state, status: "checking", error: "" }));
    const { update, state } = await checkForUpdate();
    updateRef.current = update;
    setUpdateState(state);
    if (!update && state.status !== "error") toast.success("当前已是最新版本");
  };

  const doInstallUpdate = async () => {
    if (!updateRef.current) return;
    try { await installUpdate(updateRef.current, (partial) => setUpdateState((state) => ({ ...state, ...partial }))); }
    catch (error) { const failure = normalizeFailure(error); setUpdateState((state) => ({ ...state, status: "error", error: failure.message })); toast.error(failure.message); }
  };

  if (!snapshot) return <div className="startup-screen"><span className="startup-mark"><i /><i /></span>{fatalError ? <><strong>ProxyTalk 无法启动</strong><p>{fatalError}</p><Button onClick={() => window.location.reload()}><RefreshCw size={15} />重试</Button></> : <><LoaderCircle className="spin" size={24} /><strong>正在连接本地回复运行时</strong><p>聊天数据不会离开这台电脑，除非你主动调用模型。</p></>}</div>;

  return <div className="app-shell">
    <TitleBar version={version} onSettings={() => setSettingsOpen(true)} />
    <div className="workspace-grid">
      <ProjectRail projects={snapshot.projects} selectedId={selectedId} runtime={snapshot.runtime} unreadCounts={unreadCounts} onSelect={selectProject} onAdd={openNewProject} onToggleRuntime={() => void toggleRuntime()} onSettings={() => setSettingsOpen(true)} />
      <ConversationPane project={selected} messages={selectedMessages} loading={loadingMessages} onEdit={() => setProjectDrawer("edit")} onExport={() => setExportOpen(true)} onLoadImage={loadImage} />
      <DraftPanel project={selected} draft={selectedDraft} busy={snapshot.runtime.activeGenerations > 0 && selectedDraft?.status === "generating"} onGenerate={() => void queueDraft("draft.generate")} onRewrite={(style) => void queueDraft("draft.rewrite", style)} onSave={(content) => void saveDraft(content)} onCopy={(content) => void copyDraft(content)} onFill={(content) => void fillDraft(content)} onApproveTool={(trace) => void approveTool(trace)} />
    </div>
    <ProjectDrawer open={projectDrawer !== null} project={projectDrawer === "edit" ? selected : undefined} chats={chats} loadingChats={loadingChats} providers={snapshot.providers} mcpServers={snapshot.mcpServers} onClose={() => setProjectDrawer(null)} onSave={saveProject} onDelete={deleteProject} />
    <SettingsDrawer open={settingsOpen} snapshot={snapshot} updateState={updateState} busy={busy} onClose={() => setSettingsOpen(false)} onSelectWechat={selectWechat} onUnlockWechat={unlockWechat} onDetectWechat={detectWechat} onSaveImageKey={saveImageKey} onScanImageKey={scanImageKey} onSaveProvider={saveProvider} onTestProvider={testProvider} onSaveMcp={saveMcp} onTestMcp={testMcp} onSaveSettings={saveSettings} onCheckUpdate={checkUpdate} onInstallUpdate={doInstallUpdate} />
    <ExportDialog open={exportOpen} projects={snapshot.projects} initialProjectId={selectedId} busy={busy === "export"} onClose={() => setExportOpen(false)} onExport={exportChat} />
    {updateState.status === "available" && !settingsOpen && <div className="update-notice"><span className="update-notice-icon"><DownloadCloud size={20} /></span><div><strong>{updateState.version} 可以安装</strong><p>已通过签名清单发现新版本，由你确认后才会更新。</p></div><Button variant="quiet" onClick={() => setSettingsOpen(true)}>查看更新</Button><IconButton label="稍后提醒" onClick={() => setUpdateState((state) => ({ ...state, status: "idle" }))}><X size={15} /></IconButton></div>}
  </div>;
}

function handleRuntimeEvent(
  envelope: RuntimeEventEnvelope,
  setSnapshot: React.Dispatch<React.SetStateAction<AppSnapshot | undefined>>,
  setMessages: React.Dispatch<React.SetStateAction<Record<string, ChatMessage[]>>>,
  setUnread: React.Dispatch<React.SetStateAction<Record<string, number>>>,
  selected: React.MutableRefObject<string>,
  runtimeMessageIds: React.MutableRefObject<Set<string>>,
) {
  const event = envelope.event;
  if (event.kind === "message.appended" && event.message) {
    const message = event.message as ChatMessage;
    if (runtimeMessageIds.current.has(message.id)) return;
    rememberMessageId(runtimeMessageIds.current, message.id);
    setMessages((current) => appendMessage(current, message));
    if (message.direction === "incoming" && message.projectId !== selected.current) {
      setUnread((current) => ({ ...current, [message.projectId]: (current[message.projectId] ?? 0) + 1 }));
    }
  } else if (event.kind === "draft.updated" && event.draft) {
    const draft = event.draft as Draft;
    setSnapshot((current) => current ? { ...current, drafts: { ...current.drafts, [draft.projectId]: draft } } : current);
  } else if (event.kind === "project.updated" && event.project) {
    const project = event.project as Project;
    setSnapshot((current) => current ? { ...current, projects: upsert(current.projects, project) } : current);
  } else if (event.kind === "project.deleted" && typeof event.projectId === "string") {
    const projectId = event.projectId;
    setSnapshot((current) => {
      if (!current) return current;
      const drafts = { ...current.drafts };
      delete drafts[projectId];
      return { ...current, projects: current.projects.filter((project) => project.id !== projectId), drafts };
    });
    setMessages((current) => {
      if (!(projectId in current)) return current;
      const next = { ...current };
      delete next[projectId];
      return next;
    });
    setUnread((current) => {
      if (!(projectId in current)) return current;
      const next = { ...current };
      delete next[projectId];
      return next;
    });
  } else if (event.kind === "runtime.status" && event.scope === "listener") {
    setSnapshot((current) => current ? {
      ...current,
      runtime: {
        running: typeof event.running === "boolean" ? event.running : event.status !== "stopped",
        live: typeof event.live === "boolean" ? event.live : event.status === "live",
        activeGenerations: typeof event.activeGenerations === "number" ? event.activeGenerations : current.runtime.activeGenerations,
        queuedGenerations: typeof event.queuedGenerations === "number" ? event.queuedGenerations : current.runtime.queuedGenerations,
      },
    } : current);
  } else if (event.kind === "runtime.error") {
    toast.error(typeof event.message === "string" ? event.message : "后台运行时发生错误", { id: `${event.scope}:${event.code}`, duration: 6000 });
  }
}

function rememberMessageId(ids: Set<string>, id: string) {
  if (ids.size >= 5000) ids.clear();
  ids.add(id);
}

function reportError(error: unknown) {
  const failure = normalizeFailure(error);
  toast.error(failure.message, { description: failure.retryable ? "可以稍后重试" : undefined, duration: 6500 });
}

function upsert<T extends { id: string }>(items: T[], item: T): T[] {
  const index = items.findIndex((value) => value.id === item.id);
  if (index < 0) return [item, ...items];
  return items.map((value) => value.id === item.id ? item : value);
}

function emptyDraft(projectId: string): Draft {
  return { projectId, content: "", status: "idle", basedOn: [], model: "", toolTrace: [], stale: false, errorCode: "", updatedAt: "" };
}
