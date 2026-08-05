import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";

export interface UpdateState {
  status: "idle" | "checking" | "available" | "downloading" | "ready" | "error";
  version: string;
  notes: string;
  progress: number;
  error: string;
}

export async function checkForUpdate(): Promise<{ update: Update | null; state: UpdateState }> {
  try {
    const update = await check();
    if (!update) {
      return { update: null, state: { status: "idle", version: "", notes: "", progress: 0, error: "" } };
    }
    return {
      update,
      state: {
        status: "available",
        version: `V${update.version}`,
        notes: typeof update.body === "string" ? update.body : "",
        progress: 0,
        error: "",
      },
    };
  } catch (error) {
    return {
      update: null,
      state: {
        status: "error",
        version: "",
        notes: "",
        progress: 0,
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export async function installUpdate(update: Update, onState: (state: Partial<UpdateState>) => void): Promise<void> {
  let downloaded = 0;
  let total = 0;
  onState({ status: "downloading", progress: 0 });
  await update.download((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength ?? 0;
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onState({ progress: total ? Math.min(100, Math.round((downloaded / total) * 100)) : 0 });
    } else if (event.event === "Finished") {
      onState({ status: "ready", progress: 100 });
    }
  });
  await invoke("prepare_update");
  await update.install();
  await relaunch();
}
