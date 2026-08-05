import { Minus, Settings, Square, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { IconButton } from "./ui";

const windowCommand = (command: string) => {
  void invoke(command).catch(() => toast.error("无法操作 ProxyTalk 窗口。"));
};

export function TitleBar({ version, onSettings }: { version: string; onSettings: () => void }) {
  return <header className="titlebar" data-tauri-drag-region>
    <div className="brand" data-tauri-drag-region>
      <span className="brand-mark" aria-hidden="true"><i /><i /></span>
      <strong>ProxyTalk</strong>
      <span className="version-chip">{version || "V0.0.1"}</span>
    </div>
    <div className="window-actions">
      <IconButton label="全局设置" onClick={onSettings}><Settings size={16} /></IconButton>
      <IconButton label="最小化" onClick={() => windowCommand("window_minimize")}><Minus size={16} /></IconButton>
      <IconButton label="最大化或还原" onClick={() => windowCommand("window_toggle_maximize")}><Square size={13} /></IconButton>
      <IconButton label="关闭" className="window-close" onClick={() => windowCommand("window_close")}><X size={17} /></IconButton>
    </div>
  </header>;
}
