import { CalendarRange, Download, FileJson2, FileText, FolderArchive } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Project } from "../types";
import { Button, Drawer, Field, Input } from "./ui";

export function ExportDialog({ open, projects, initialProjectId, busy, onClose, onExport }: {
  open: boolean;
  projects: Project[];
  initialProjectId: string;
  busy: boolean;
  onClose: () => void;
  onExport: (projectId: string, startTime: number, endTime: number) => Promise<void>;
}) {
  const [projectId, setProjectId] = useState(initialProjectId);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setProjectId(initialProjectId || projects[0]?.id || "");
    setStart("");
    setEnd("");
    setError("");
  }, [open, initialProjectId, projects]);
  const selected = useMemo(() => projects.find((item) => item.id === projectId), [projectId, projects]);
  const submit = async () => {
    const startTime = start ? Math.floor(new Date(start).getTime() / 1000) : 0;
    const endTime = end ? Math.floor(new Date(end).getTime() / 1000) : 0;
    if ((start && !Number.isFinite(startTime)) || (end && !Number.isFinite(endTime))) {
      setError("日期范围无效。");
      return;
    }
    if (startTime && endTime && startTime > endTime) {
      setError("开始时间不能晚于结束时间。");
      return;
    }
    setError("");
    try {
      await onExport(projectId, startTime, endTime);
      onClose();
    } catch {
      // The application-level handler already presents a concrete runtime error.
    }
  };
  return <Drawer open={open} title="导出聊天记录" eyebrow="PORTABLE ARCHIVE" onClose={onClose}>
    <div className="export-form">
      <div className="export-intro"><FolderArchive size={24} /><div><strong>生成独立、可回读的聊天归档</strong><p>一次导出同时包含 Markdown、结构化 JSON 和独立媒体目录。</p></div></div>
      <Field label="聊天项目"><select className="select" value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((project) => <option key={project.id} value={project.id}>{project.name} · {project.kind === "group" ? "群聊" : "单聊"}</option>)}</select></Field>
      <div className="form-grid two">
        <Field label="开始时间" hint="留空表示从第一条记录开始。"><Input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} /></Field>
        <Field label="结束时间" hint="留空表示导出到最新记录。"><Input type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} /></Field>
      </div>
      <div className="export-formats"><span><FileText size={16} /><strong>chat.md</strong><small>适合阅读</small></span><span><FileJson2 size={16} /><strong>chat.json</strong><small>适合回读</small></span><span><CalendarRange size={16} /><strong>{start || end ? "指定范围" : "全部时间"}</strong><small>{selected?.name ?? "请选择项目"}</small></span></div>
      {error && <div className="inline-warning">{error}</div>}
      <footer className="drawer-footer"><span /><span /><Button variant="quiet" onClick={onClose}>取消</Button><Button disabled={busy || !projectId} onClick={() => void submit()}><Download size={15} />{busy ? "正在导出" : "选择目录并导出"}</Button></footer>
    </div>
  </Drawer>;
}
