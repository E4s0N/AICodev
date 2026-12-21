import { describe, expect, it } from "vite-plus/test";

import {
  AICODEV_MCP_TOOL_NAMES,
  resolveAICodevMcpSummaryAction,
  resolveAICodevMcpToolPresentation,
} from "./aicodevMcpToolPresentation.ts";

describe("resolveAICodevMcpToolPresentation", () => {
  it("recognizes every aicodev tool across provider prefixes and completion suffixes", () => {
    for (const tool of AICODEV_MCP_TOOL_NAMES) {
      const presentation = resolveAICodevMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__aicodev__",
        "AICodev.",
        "aicodev.",
        "aicodev-direct.",
        "mcp__aicodev_direct__",
        "aicodev/",
        "aicodev:",
        "mcp_aicodev_",
        "AICodev ",
        "aicodev ",
        "aicodev · ",
      ]) {
        expect(resolveAICodevMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveAICodevMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveAICodevMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveAICodevMcpSummaryAction("mcp__aicodev__aicodev_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveAICodevMcpSummaryAction("aicodev_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveAICodevMcpSummaryAction("aicodev_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveAICodevMcpSummaryAction("aicodev_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(resolveAICodevMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveAICodevMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
