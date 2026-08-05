import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { RuntimeEventEnvelope, RuntimeFailure } from "../types";

export interface BootstrapInfo {
  name: string;
  version: string;
  displayVersion: string;
  platform: string;
}

export async function bootstrap(): Promise<BootstrapInfo> {
  return invoke<BootstrapInfo>("bootstrap");
}

export async function runtimeRequest<T>(body: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>("runtime_request", { body });
  } catch (error) {
    throw normalizeFailure(error);
  }
}

export function onRuntimeEvent(handler: (event: RuntimeEventEnvelope) => void): Promise<UnlistenFn> {
  return listen<RuntimeEventEnvelope>("proxytalk-runtime-event", ({ payload }) => handler(payload));
}

export async function fillWechatInput(chatTitle: string, text: string): Promise<{ filled: boolean; chatTitle: string; characters: number }> {
  try {
    return await invoke("fill_wechat_input", { chatTitle, text });
  } catch (error) {
    throw normalizeFailure(error);
  }
}

export function normalizeFailure(error: unknown): RuntimeFailure {
  if (typeof error === "object" && error !== null) {
    const value = error as Partial<RuntimeFailure>;
    if (typeof value.message === "string") {
      return {
        code: typeof value.code === "string" ? value.code : "UNKNOWN_ERROR",
        message: value.message,
        retryable: Boolean(value.retryable),
        details: value.details,
      };
    }
  }
  return {
    code: "UNKNOWN_ERROR",
    message: typeof error === "string" ? error : "操作失败，请稍后重试。",
  };
}
