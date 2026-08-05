import { Check, Clipboard, CornerDownLeft, Feather, LoaderCircle, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import clsx from "clsx";
import type { Draft, Project, ToolTrace } from "../types";
import { Badge, Button, EmptyState, Textarea } from "./ui";

export function DraftPanel({ project, draft, busy, onGenerate, onRewrite, onSave, onCopy, onFill, onApproveTool }: {
  project?: Project;
  draft?: Draft;
  busy: boolean;
  onGenerate: () => void;
  onRewrite: (style: "shorter" | "polite" | "casual" | "regenerate") => void;
  onSave: (content: string) => void;
  onCopy: (content: string) => void;
  onFill: (content: string) => void;
  onApproveTool: (trace: ToolTrace) => void;
}) {
  const [content, setContent] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setContent(draft?.content ?? ""), [draft?.content, project?.id]);
  if (!project) return <aside className="draft-panel draft-panel-empty"><EmptyState icon={<Feather size={28} />} title="回复草稿" body="选择项目后，生成的草稿会一直留在这里，直到你采纳或继续修改。" /></aside>;
  const generating = draft?.status === "generating" || busy;
  const approvals = draft?.status === "awaiting_tool_approval" ? draft.toolTrace : [];
  const statusTone = draft?.status === "error" || draft?.stale ? "warn" : draft?.status === "ready" ? "good" : "neutral";
  const statusLabel = draft?.stale ? "上下文已更新" : draft?.status === "generating" ? "生成中" : draft?.status === "ready" ? "可采纳" : draft?.status === "error" ? "生成失败" : draft?.status === "awaiting_tool_approval" ? "等待工具确认" : "尚无草稿";
  return <aside className="draft-panel">
    <header className="draft-header"><div><span className="eyebrow">REPLY WORKBENCH</span><h2>回复草稿</h2></div><Badge tone={statusTone}>{statusLabel}</Badge></header>
    <div className="draft-context"><span>项目提示</span><p>{project.prompt || "未设置额外口吻，使用安全默认回复规则。"}</p></div>
    {approvals.length > 0 && <div className="approval-stack">
      {approvals.map((trace, index) => <div className="approval-card" key={`${trace.serverId}:${trace.toolName}:${JSON.stringify(trace.arguments ?? {})}:${index}`}><ShieldAlert size={18} /><div><strong>工具需要确认</strong><span>{trace.toolName}</span><p>{trace.description || "此 MCP 工具未声明为只读。"}</p><Button variant="quiet" onClick={() => onApproveTool(trace)}>允许本次调用</Button></div></div>)}
    </div>}
    <div className={clsx("draft-editor", generating && "draft-editor-generating")}>
      {generating && <div className="draft-generating"><LoaderCircle className="spin" size={24} /><span>正在结合最新聊天与项目上下文…</span></div>}
      <Textarea aria-label="回复草稿" value={content} placeholder="收到消息后自动生成，或点击“生成回复”…" onChange={(event) => setContent(event.target.value)} onBlur={() => content !== (draft?.content ?? "") && onSave(content)} />
      <div className="draft-count">{content.length} 字</div>
    </div>
    <div className="rewrite-grid">
      <Button variant="quiet" disabled={generating} onClick={() => onRewrite("shorter")}>更简短</Button>
      <Button variant="quiet" disabled={generating} onClick={() => onRewrite("polite")}>更礼貌</Button>
      <Button variant="quiet" disabled={generating} onClick={() => onRewrite("casual")}>更随意</Button>
      <Button variant="quiet" disabled={generating} onClick={() => onRewrite("regenerate")}><RefreshCw size={14} />换一个</Button>
    </div>
    <div className="draft-actions">
      <Button variant="ghost" disabled={generating} onClick={onGenerate}><Sparkles size={16} />生成回复</Button>
      <Button variant="quiet" disabled={!content} onClick={() => { onCopy(content); setCopied(true); window.setTimeout(() => setCopied(false), 1400); }}>{copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? "已复制" : "复制"}</Button>
      <Button disabled={!content || generating} onClick={() => onFill(content)}><CornerDownLeft size={16} />填入微信</Button>
    </div>
    <p className="never-send-note"><span>ENTER LOCK</span> ProxyTalk 只填入，不会点击或模拟发送。</p>
  </aside>;
}
