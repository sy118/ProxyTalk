import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Draft, Project } from "../types";
import { DraftPanel } from "./DraftPanel";
import { ExportDialog } from "./ExportDialog";

afterEach(cleanup);

const project = (id = "p1", name = "朋友"): Project => ({
  id,
  accountId: "me",
  chatId: `chat-${id}`,
  chatTitle: name,
  name,
  kind: "direct",
  enabled: true,
  prompt: "自然简洁",
  summary: "",
  trigger: { mode: "auto", keywords: [], senderIds: [], mentionMe: false, quietWindowMs: 1800 },
  providerId: "provider",
  skillPaths: [],
  mcpServerIds: [],
  revision: 1,
  createdAt: "",
  updatedAt: "",
});

const draft: Draft = {
  projectId: "p1",
  content: "原始草稿",
  status: "ready",
  basedOn: ["m1"],
  model: "model",
  toolTrace: [],
  stale: false,
  errorCode: "",
  updatedAt: "",
};

describe("reply workbench", () => {
  it("keeps the main draft editable and exposes explicit rewrite/copy/fill actions", () => {
    const onRewrite = vi.fn();
    const onSave = vi.fn();
    const onCopy = vi.fn();
    const onFill = vi.fn();
    const view = render(<DraftPanel project={project()} draft={draft} busy={false} onGenerate={vi.fn()} onRewrite={onRewrite} onSave={onSave} onCopy={onCopy} onFill={onFill} onApproveTool={vi.fn()} />);
    fireEvent.click(view.getByText("更简短"));
    expect(onRewrite).toHaveBeenCalledWith("shorter");
    const editor = view.getByLabelText("回复草稿");
    fireEvent.change(editor, { target: { value: "修改后的草稿" } });
    fireEvent.blur(editor);
    expect(onSave).toHaveBeenCalledWith("修改后的草稿");
    fireEvent.click(view.getByText("复制"));
    fireEvent.click(view.getByText("填入微信"));
    expect(onCopy).toHaveBeenCalledWith("修改后的草稿");
    expect(onFill).toHaveBeenCalledWith("修改后的草稿");
  });

  it("exports a chosen project with a local-time range", async () => {
    const onExport = vi.fn().mockResolvedValue(undefined);
    const projects = [project("p1", "朋友"), project("p2", "同事")];
    const view = render(<ExportDialog open projects={projects} initialProjectId="p1" busy={false} onClose={vi.fn()} onExport={onExport} />);
    fireEvent.change(view.getByLabelText("聊天项目"), { target: { value: "p2" } });
    fireEvent.change(view.getByLabelText(/^开始时间/), { target: { value: "2026-08-01T09:30" } });
    fireEvent.change(view.getByLabelText(/^结束时间/), { target: { value: "2026-08-02T18:00" } });
    fireEvent.click(view.getByText("选择目录并导出"));
    await waitFor(() => expect(onExport).toHaveBeenCalledWith(
      "p2",
      Math.floor(new Date("2026-08-01T09:30").getTime() / 1000),
      Math.floor(new Date("2026-08-02T18:00").getTime() / 1000),
    ));
  });

  it("rejects an inverted export range before opening a destination", async () => {
    const onExport = vi.fn().mockResolvedValue(undefined);
    const view = render(<ExportDialog open projects={[project()]} initialProjectId="p1" busy={false} onClose={vi.fn()} onExport={onExport} />);
    fireEvent.change(view.getByLabelText(/^开始时间/), { target: { value: "2026-08-03T09:30" } });
    fireEvent.change(view.getByLabelText(/^结束时间/), { target: { value: "2026-08-02T18:00" } });
    fireEvent.click(view.getByText("选择目录并导出"));
    expect(await view.findByText("开始时间不能晚于结束时间。")).toBeTruthy();
    expect(onExport).not.toHaveBeenCalled();
  });
});
