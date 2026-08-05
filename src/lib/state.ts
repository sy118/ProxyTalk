import type { ChatMessage } from "../types";

export function mergeMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
  max = 1000,
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const message of [...current, ...incoming]) byId.set(message.id, message);
  return [...byId.values()]
    .sort((left, right) => (
      left.createTime - right.createTime
      || left.sortSeq - right.sortSeq
      || left.localId - right.localId
      || left.id.localeCompare(right.id)
    ))
    .slice(-max);
}

export function appendMessage(cache: Record<string, ChatMessage[]>, message: ChatMessage, max = 1000): Record<string, ChatMessage[]> {
  const messages = cache[message.projectId] ?? [];
  if (messages.some((item) => item.id === message.id)) return cache;
  return { ...cache, [message.projectId]: mergeMessages(messages, [message], max) };
}

export function displayVersion(version: string): string {
  return `V${version.replace(/^V/i, "")}`;
}
