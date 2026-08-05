import { BotMessageSquare, CirclePlus, MessageCircleMore, Pause, Play, Settings2 } from "lucide-react";
import clsx from "clsx";
import type { Project, RuntimeStatus } from "../types";
import { Badge, IconButton } from "./ui";

export function ProjectRail({ projects, selectedId, runtime, unreadCounts, onSelect, onAdd, onToggleRuntime, onSettings }: {
  projects: Project[];
  selectedId: string;
  runtime: RuntimeStatus;
  unreadCounts: Record<string, number>;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onToggleRuntime: () => void;
  onSettings: () => void;
}) {
  return <aside className="project-rail">
    <div className="rail-heading">
      <div><span className="eyebrow">LIVE PROJECTS</span><h1>聊天项目</h1></div>
      <IconButton label="新增聊天项目" onClick={onAdd}><CirclePlus size={19} /></IconButton>
    </div>
    <div className="listener-card">
      <span className={clsx("pulse", runtime.live && runtime.running && "pulse-live")} />
      <div><strong>{runtime.running ? (runtime.live ? "实时监听中" : "正在接入微信") : "监听已暂停"}</strong><span>{runtime.activeGenerations ? `${runtime.activeGenerations} 份草稿生成中` : "只读取已选择的聊天"}</span></div>
      <IconButton label={runtime.running ? "暂停监听" : "开始监听"} onClick={onToggleRuntime}>{runtime.running ? <Pause size={15} /> : <Play size={15} />}</IconButton>
    </div>
    <nav className="project-list" aria-label="聊天项目">
      {projects.map((project, index) => <button
        key={project.id}
        className={clsx("project-item", selectedId === project.id && "project-item-active")}
        onClick={() => onSelect(project.id)}
        style={{ "--enter-delay": `${index * 35}ms` } as React.CSSProperties}
      >
        <span className="project-avatar">{project.kind === "group" ? <BotMessageSquare size={19} /> : <MessageCircleMore size={19} />}</span>
        <span className="project-copy"><strong>{project.name}</strong><small>{project.kind === "group" ? "群聊" : "单聊"} · {project.enabled ? "已启用" : "已停用"}</small></span>
        {unreadCounts[project.id] ? <span className="project-unread">{Math.min(99, unreadCounts[project.id])}{unreadCounts[project.id] > 99 ? "+" : ""}</span> : <span className={clsx("project-dot", project.enabled && "project-dot-on")} />}
      </button>)}
      {!projects.length && <div className="rail-empty"><MessageCircleMore size={26} /><strong>还没有项目</strong><span>选择一个微信聊天开始</span></div>}
    </nav>
    <div className="rail-footer">
      <button onClick={onSettings}><Settings2 size={16} /><span>设置与连接</span></button>
      <Badge tone={runtime.live ? "good" : "neutral"}>{runtime.live ? "LIVE" : "IDLE"}</Badge>
    </div>
  </aside>;
}
