import { Download, Image, Link2, MessageCircleMore, Mic2, PencilLine, Quote, Users } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import clsx from "clsx";
import type { ChatMessage, Project } from "../types";
import { Badge, Button, EmptyState, IconButton } from "./ui";

const kindIcon = (kind: ChatMessage["kind"]) => {
  if (kind === "image") return <Image size={14} />;
  if (kind === "voice") return <Mic2 size={14} />;
  if (kind === "link" || kind === "file") return <Link2 size={14} />;
  if (kind === "quote") return <Quote size={14} />;
  return null;
};

export function ConversationPane({ project, messages, loading, onEdit, onExport }: {
  project?: Project;
  messages: ChatMessage[];
  loading: boolean;
  onEdit: () => void;
  onExport: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length, project?.id]);
  const backlog = useMemo(() => messages.filter((message) => message.backlog).length, [messages]);
  if (!project) {
    return <main className="conversation-pane conversation-empty"><EmptyState icon={<MessageCircleMore size={30} />} title="选择一个聊天项目" body="这里会显示实时聊天；右侧同时保留一份可编辑回复草稿。" /></main>;
  }
  return <main className="conversation-pane">
    <header className="conversation-header">
      <div className="conversation-identity"><span className="conversation-avatar">{project.kind === "group" ? <Users size={20} /> : project.name.slice(0, 1)}</span><div><span className="eyebrow">{project.kind === "group" ? "GROUP THREAD" : "DIRECT THREAD"}</span><h2>{project.name}</h2></div></div>
      <div className="conversation-actions"><Badge tone={project.enabled ? "good" : "neutral"}>{project.enabled ? "已启用" : "已停用"}</Badge><IconButton label="编辑项目" onClick={onEdit}><PencilLine size={16} /></IconButton><Button variant="quiet" onClick={onExport}><Download size={15} />导出</Button></div>
    </header>
    {backlog > 0 && <div className="backlog-banner"><span>{backlog} 条消息来自离线期间，已补入上下文但未自动生成回复。</span></div>}
    <div className="message-stream" ref={scrollRef}>
      {loading && <div className="message-loading"><span /><span /><span /></div>}
      {!loading && !messages.length && <EmptyState title="等待第一条消息" body="ProxyTalk 会从持久游标继续读取；原始微信数据库不会被修改。" />}
      {messages.map((message, index) => {
        const previous = messages[index - 1];
        const day = new Date(message.createTime * 1000).toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });
        const previousDay = previous ? new Date(previous.createTime * 1000).toDateString() : "";
        const showDay = !previous || previousDay !== new Date(message.createTime * 1000).toDateString();
        if (message.direction === "system") return <div key={message.id}>{showDay && <div className="day-separator"><span>{day}</span></div>}<div className="system-message">{message.text}</div></div>;
        return <div key={message.id}>
          {showDay && <div className="day-separator"><span>{day}</span></div>}
          <article className={clsx("message-row", message.direction === "outgoing" && "message-row-me", message.backlog && "message-backlog")}>
            <div className="message-meta"><strong>{message.direction === "outgoing" ? "我" : (message.senderName || project.name)}</strong><time>{new Date(message.createTime * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time>{message.backlog && <span>补读</span>}</div>
            <div className="message-bubble">{kindIcon(message.kind) && <span className="message-kind">{kindIcon(message.kind)}</span>}<p>{message.text || `[${message.kind}]`}</p>{message.quote && <blockquote><strong>{message.quote.sender || "引用"}</strong>{message.quote.text}</blockquote>}</div>
          </article>
        </div>;
      })}
    </div>
  </main>;
}
