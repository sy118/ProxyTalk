export type ChatKind = "direct" | "group";
export type DraftStatus = "idle" | "generating" | "ready" | "error" | "awaiting_tool_approval";

export interface TriggerPolicy {
  mode: "auto" | "manual" | "rules";
  keywords: string[];
  senderIds: string[];
  mentionMe: boolean;
  quietWindowMs: number;
}

export interface Project {
  id: string;
  accountId: string;
  chatId: string;
  chatTitle: string;
  name: string;
  kind: ChatKind;
  enabled: boolean;
  prompt: string;
  summary: string;
  trigger: TriggerPolicy;
  providerId: string;
  skillPaths: string[];
  mcpServerIds: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface Chat {
  accountId: string;
  chatId: string;
  displayName: string;
  kind: ChatKind;
  lastMessage: string;
  lastTimestamp: number;
  unread: number;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  sourceDb: string;
  localId: number;
  serverId: number;
  sortSeq: number;
  createTime: number;
  senderId: string;
  senderName: string;
  direction: "incoming" | "outgoing" | "system";
  kind: "text" | "image" | "voice" | "video" | "link" | "file" | "quote" | "system" | "unknown";
  text: string;
  quote?: { sender?: string; text?: string } | null;
  media: Array<Record<string, unknown>>;
  mentionedMe: boolean;
  backlog: boolean;
}

export interface ImagePreview {
  available: boolean;
  mimeType: string;
  dataBase64: string;
  reason: string;
}

export interface ToolTrace {
  serverId: string;
  toolName: string;
  arguments?: Record<string, unknown>;
  description?: string;
  result?: string;
}

export interface Draft {
  projectId: string;
  content: string;
  status: DraftStatus;
  basedOn: string[];
  model: string;
  toolTrace: ToolTrace[];
  stale: boolean;
  errorCode: string;
  updatedAt: string;
}

export interface ProviderProfile {
  id: string;
  name: string;
  kind: "openai_compatible" | "anthropic";
  baseUrl: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  supportsVision: boolean;
  secretRef: string;
  hasSecret: boolean;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

export interface McpServer {
  id: string;
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  url?: string;
  secretRef: string;
  hasSecret: boolean;
  catalog: McpTool[];
  lastError: string;
  testedAt?: string | null;
  enabled: boolean;
}

export interface WechatStatus {
  platformSupported: boolean;
  running: boolean;
  configuredDbDir: string;
  accounts: Array<{ accountId: string; dbDir: string; selected: boolean }>;
  keyCount: number;
  databaseCount: number;
  coveredDatabaseCount: number;
  ready: boolean;
  imageKeyConfigured: boolean;
  imageKeyVerified: boolean;
}

export interface RuntimeStatus {
  running: boolean;
  live: boolean;
  activeGenerations: number;
  queuedGenerations: number;
}

export interface Settings {
  wechatDbDir: string;
  pollIntervalSeconds: number;
  contextMessageLimit: number;
  contextCharacterLimit: number;
  voiceTranscription: boolean;
  voiceCommand: string;
  voiceModelPath: string;
  voiceArguments: string[];
  imageSearchRoots: string[];
}

export interface AppSnapshot {
  settings: Settings;
  providers: ProviderProfile[];
  mcpServers: McpServer[];
  projects: Project[];
  drafts: Record<string, Draft>;
  wechat: WechatStatus;
  runtime: RuntimeStatus;
}

export interface RuntimeEventEnvelope {
  type: "event";
  seq?: number;
  event: Record<string, unknown> & { kind: string };
}

export interface RuntimeFailure {
  code: string;
  message: string;
  retryable?: boolean;
  details?: Record<string, unknown>;
}
