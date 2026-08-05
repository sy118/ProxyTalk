import { open } from "@tauri-apps/plugin-dialog";
import { Check, FolderOpen, MessageCircleMore, Search, Trash2, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { toast } from "sonner";
import type { Chat, McpServer, Project, ProviderProfile, TriggerPolicy } from "../types";
import { Button, Drawer, Field, Input, Textarea } from "./ui";

const defaultTrigger = (kind: "direct" | "group"): TriggerPolicy => ({
  mode: kind === "direct" ? "auto" : "manual",
  keywords: [],
  senderIds: [],
  mentionMe: false,
  quietWindowMs: 1800,
});

export function ProjectDrawer({ open: shown, project, chats, loadingChats, providers, mcpServers, onClose, onSave, onDelete }: {
  open: boolean;
  project?: Project;
  chats: Chat[];
  loadingChats: boolean;
  providers: ProviderProfile[];
  mcpServers: McpServer[];
  onClose: () => void;
  onSave: (project: Project) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Project | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDraft(project ? structuredClone(project) : null);
    setQuery("");
  }, [project, shown]);
  const filtered = useMemo(() => {
    const value = query.trim().toLocaleLowerCase();
    return chats.filter((chat) => !value || chat.displayName.toLocaleLowerCase().includes(value) || chat.chatId.toLocaleLowerCase().includes(value));
  }, [chats, query]);
  const selectChat = (chat: Chat) => setDraft({
    id: crypto.randomUUID(), accountId: chat.accountId, chatId: chat.chatId, chatTitle: chat.displayName, name: chat.displayName,
    kind: chat.kind, enabled: true, prompt: "", summary: "", trigger: defaultTrigger(chat.kind),
    providerId: providers[0]?.id ?? "", skillPaths: [], mcpServerIds: [], revision: 0,
    createdAt: "", updatedAt: "",
  });
  const update = <K extends keyof Project>(key: K, value: Project[K]) => setDraft((current) => current ? { ...current, [key]: value } : current);
  const updateTrigger = <K extends keyof TriggerPolicy>(key: K, value: TriggerPolicy[K]) => setDraft((current) => current ? { ...current, trigger: { ...current.trigger, [key]: value } } : current);
  const chooseSkill = async () => {
    try {
      const result = await open({ directory: true, multiple: false, title: "选择包含 SKILL.md 的目录" });
      if (typeof result === "string" && draft && !draft.skillPaths.includes(result)) update("skillPaths", [...draft.skillPaths, result]);
    } catch {
      toast.error("无法打开 Skill 目录选择器。");
    }
  };
  const save = async () => {
    if (!draft || !draft.name.trim()) return;
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch {
      // The application-level handler already showed the concrete validation error.
    } finally {
      setSaving(false);
    }
  };
  return <Drawer open={shown} title={project ? "项目设置" : (draft ? "新建聊天项目" : "选择微信聊天")} eyebrow="PROJECT CONTEXT" onClose={onClose} wide>
    {!draft ? <div className="chat-picker">
      <div className="search-box"><Search size={16} /><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索备注、昵称或 wxid" autoFocus /></div>
      {loadingChats && <div className="picker-loading">正在安全读取微信会话…</div>}
      {!loadingChats && !filtered.length && <div className="picker-empty"><MessageCircleMore size={28} /><strong>没有可选择的会话</strong><span>先在全局设置中完成微信检测和密钥扫描。</span></div>}
      <div className="chat-picker-list">{filtered.map((chat) => <button key={chat.chatId} onClick={() => selectChat(chat)}><span className="chat-picker-avatar">{chat.kind === "group" ? <Users size={18} /> : chat.displayName.slice(0, 1)}</span><span><strong>{chat.displayName}</strong><small>{chat.lastMessage || chat.chatId}</small></span><time>{chat.lastTimestamp ? new Date(chat.lastTimestamp * 1000).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) : ""}</time></button>)}</div>
    </div> : <div className="project-form">
      <section className="form-section"><span className="section-number">01</span><div className="section-content"><h3>项目身份</h3><div className="form-grid two"><Field label="项目名称"><Input value={draft.name} onChange={(event) => update("name", event.target.value)} /></Field><Field label="当前微信聊天标题" hint="仅用于“填入微信”前的安全匹配；备注或群名变化后请同步修改。"><Input value={draft.chatTitle} onChange={(event) => update("chatTitle", event.target.value)} /></Field><Field label="稳定聊天标识" className="span-two"><Input value={draft.chatId} disabled /></Field></div><label className="switch-row"><input type="checkbox" checked={draft.enabled} onChange={(event) => update("enabled", event.target.checked)} /><span><strong>启用监听</strong><small>停用后保留历史和草稿，但不再读取新消息。</small></span></label></div></section>
      <section className="form-section"><span className="section-number">02</span><div className="section-content"><h3>回复上下文</h3><Field label="项目摘要" hint="长期背景，可随时修改；不要在这里保存 API Key。"><Textarea rows={4} value={draft.summary} onChange={(event) => update("summary", event.target.value)} placeholder="例如：对方负责设计交付，我们正在确认下周排期…" /></Field><Field label="项目提示词" hint="描述口吻、关系和回复原则。"><Textarea rows={5} value={draft.prompt} onChange={(event) => update("prompt", event.target.value)} placeholder="例如：自然、简洁；不确定时先澄清，不替我承诺具体日期。" /></Field><Field label="模型"><select className="select" value={draft.providerId} onChange={(event) => update("providerId", event.target.value)}><option value="">尚未选择</option>{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name} · {provider.model}</option>)}</select></Field></div></section>
      <section className="form-section"><span className="section-number">03</span><div className="section-content"><h3>触发策略</h3><div className="segmented">{([...(draft.kind === "direct" ? ["auto", "manual"] : ["manual", "rules", "auto"])] as TriggerPolicy["mode"][]).map((mode) => <button className={clsx(draft.trigger.mode === mode && "active")} key={mode} onClick={() => updateTrigger("mode", mode)}>{mode === "auto" ? "自动" : mode === "rules" ? "按规则" : "手动"}</button>)}</div>{draft.kind === "group" && draft.trigger.mode === "rules" && <div className="form-grid two"><Field label="关键词" hint="多个关键词用逗号分隔"><Input value={draft.trigger.keywords.join(", ")} onChange={(event) => updateTrigger("keywords", event.target.value.split(/[,，]/).map((item) => item.trim()).filter(Boolean))} /></Field><Field label="发送者 wxid" hint="多个发送者用逗号分隔"><Input value={draft.trigger.senderIds.join(", ")} onChange={(event) => updateTrigger("senderIds", event.target.value.split(/[,，]/).map((item) => item.trim()).filter(Boolean))} /></Field><label className="switch-row compact"><input type="checkbox" checked={draft.trigger.mentionMe} onChange={(event) => updateTrigger("mentionMe", event.target.checked)} /><span><strong>可靠解析到 @我 时触发</strong></span></label></div>}<Field label="连续消息合并窗口" hint="对方连续发几条消息时，等待短暂安静后生成一次。"><div className="range-row"><input type="range" min="500" max="5000" step="100" value={draft.trigger.quietWindowMs} onChange={(event) => updateTrigger("quietWindowMs", Number(event.target.value))} /><span>{(draft.trigger.quietWindowMs / 1000).toFixed(1)} 秒</span></div></Field></div></section>
      <section className="form-section"><span className="section-number">04</span><div className="section-content"><h3>Skill 与 MCP</h3><div className="skill-list">{draft.skillPaths.map((path) => <div key={path}><FolderOpen size={15} /><span title={path}>{path}</span><button onClick={() => update("skillPaths", draft.skillPaths.filter((item) => item !== path))}><X size={14} /></button></div>)}<Button variant="quiet" onClick={() => void chooseSkill()}><FolderOpen size={15} />添加只读 Skill</Button></div><div className="mcp-checks">{mcpServers.map((server) => <label key={server.id}><input type="checkbox" checked={draft.mcpServerIds.includes(server.id)} onChange={(event) => update("mcpServerIds", event.target.checked ? [...draft.mcpServerIds, server.id] : draft.mcpServerIds.filter((id) => id !== server.id))} /><span><strong>{server.name}</strong><small>{server.catalog.length} 个工具 · {server.lastError ? "最近测试失败" : server.testedAt ? "已测试" : "待测试"}</small></span></label>)}{!mcpServers.length && <p className="muted">尚未配置 MCP；可以稍后在全局设置中添加。</p>}</div></div></section>
      <footer className="drawer-footer">{project && <Button variant="danger" onClick={() => void onDelete(project.id)}><Trash2 size={15} />删除项目</Button>}<span /><Button variant="quiet" onClick={onClose}>取消</Button><Button disabled={saving || !draft.name.trim()} onClick={() => void save()}><Check size={16} />{saving ? "保存中" : "保存项目"}</Button></footer>
    </div>}
  </Drawer>;
}
