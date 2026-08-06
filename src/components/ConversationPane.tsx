import { Download, Image, Link2, MessageCircleMore, Mic2, PencilLine, Quote, Users } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { ChatMessage, ImagePreview, Project } from "../types";
import { Badge, Button, EmptyState, IconButton } from "./ui";

const BOTTOM_THRESHOLD_PX = 56;

const kindIcon = (kind: ChatMessage["kind"]) => {
  if (kind === "image") return <Image size={14} />;
  if (kind === "voice") return <Mic2 size={14} />;
  if (kind === "link" || kind === "file") return <Link2 size={14} />;
  if (kind === "quote") return <Quote size={14} />;
  return null;
};

export function ConversationPane({ project, messages, loading, onEdit, onExport, onLoadImage }: {
  project?: Project;
  messages: ChatMessage[];
  loading: boolean;
  onEdit: () => void;
  onExport: () => void;
  onLoadImage?: (message: ChatMessage) => Promise<ImagePreview>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);
  const previousProject = useRef("");
  const previousLatestMessage = useRef("");
  const latestMessageId = messages.at(-1)?.id ?? "";

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const projectId = project?.id ?? "";
    const projectChanged = previousProject.current !== projectId;
    const latestMessageChanged = previousLatestMessage.current !== latestMessageId;
    if (projectChanged) pinnedToBottom.current = true;
    if (element && (projectChanged || (latestMessageChanged && pinnedToBottom.current))) {
      element.scrollTop = element.scrollHeight;
    }
    previousProject.current = projectId;
    previousLatestMessage.current = latestMessageId;
  }, [latestMessageId, loading, project?.id]);

  const trackScrollPosition = () => {
    const element = scrollRef.current;
    if (!element) return;
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
    pinnedToBottom.current = remaining <= BOTTOM_THRESHOLD_PX;
  };

  const keepLatestVisibleAfterImageLoad = () => {
    if (!pinnedToBottom.current) return;
    window.requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element && pinnedToBottom.current) element.scrollTop = element.scrollHeight;
    });
  };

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
    <div className="message-stream" ref={scrollRef} onScroll={trackScrollPosition}>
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
            <div className={clsx("message-bubble", message.kind === "image" && "message-bubble-image")}>
              {kindIcon(message.kind) && <span className="message-kind">{kindIcon(message.kind)}</span>}
              <div className="message-content">
                {message.kind === "image" && <LocalChatImage message={message} onLoadImage={onLoadImage} onLayout={keepLatestVisibleAfterImageLoad} />}
                {(message.kind !== "image" || (message.text && message.text !== "[图片]")) && <p>{message.text || `[${message.kind}]`}</p>}
                {message.quote && <blockquote><strong>{message.quote.sender || "引用"}</strong>{message.quote.text}</blockquote>}
              </div>
            </div>
          </article>
        </div>;
      })}
    </div>
  </main>;
}

function LocalChatImage({ message, onLoadImage, onLayout }: {
  message: ChatMessage;
  onLoadImage?: (message: ChatMessage) => Promise<ImagePreview>;
  onLayout: () => void;
}) {
  const frameRef = useRef<HTMLSpanElement>(null);
  const [nearViewport, setNearViewport] = useState(() => typeof IntersectionObserver === "undefined");
  const [preview, setPreview] = useState<ImagePreview>();
  const [failed, setFailed] = useState("");

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    setNearViewport(false);
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: "500px 0px" });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [message.id]);

  useEffect(() => {
    let active = true;
    setPreview(undefined);
    setFailed("");
    if (!nearViewport) return () => { active = false; };
    if (!onLoadImage) {
      setFailed("图片预览服务不可用");
      return () => { active = false; };
    }
    onLoadImage(message)
      .then((value) => {
        if (!active) return;
        if (value.available && value.mimeType && value.dataBase64) setPreview(value);
        else setFailed(value.reason || "本地图片不可用");
      })
      .catch(() => { if (active) setFailed("本地图片读取失败"); });
    return () => { active = false; };
  }, [message.id, nearViewport, onLoadImage]);

  return <span className="chat-image-frame" ref={frameRef}>
    {preview
      ? <img className="chat-image" src={`data:${preview.mimeType};base64,${preview.dataBase64}`} alt="聊天图片" onLoad={onLayout} />
      : failed
        ? <span className="chat-image-status chat-image-failed"><Image size={16} />{failed}</span>
        : <span className="chat-image-status">{nearViewport ? <><span className="chat-image-loader" />正在读取图片…</> : <><Image size={16} />滚动到附近时加载图片</>}</span>}
  </span>;
}
