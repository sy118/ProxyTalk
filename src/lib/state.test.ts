import { describe, expect, it } from "vitest";
import { appendMessage, displayVersion, mergeMessages } from "./state";
import type { ChatMessage } from "../types";

const message = (id: string): ChatMessage => ({
  id, projectId: "p", sourceDb: "message_0.db", localId: 1, serverId: 0, sortSeq: 1,
  createTime: 1, senderId: "friend", senderName: "朋友", direction: "incoming", kind: "text",
  text: id, media: [], mentionedMe: false, backlog: false,
});

describe("durable UI state", () => {
  it("deduplicates overlapping runtime events", () => {
    const once = appendMessage({}, message("same"));
    expect(appendMessage(once, message("same"))).toBe(once);
  });

  it("merges persisted history with events that arrived during loading", () => {
    const newest = { ...message("new"), createTime: 3, localId: 3 };
    const oldest = { ...message("old"), createTime: 1, localId: 1 };
    expect(mergeMessages([newest], [oldest, newest]).map((item) => item.id)).toEqual(["old", "new"]);
  });

  it("always presents release versions with uppercase V", () => {
    expect(displayVersion("0.0.1")).toBe("V0.0.1");
    expect(displayVersion("v0.0.3")).toBe("V0.0.3");
  });
});
