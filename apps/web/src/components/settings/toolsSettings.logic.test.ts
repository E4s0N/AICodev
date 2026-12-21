import {
  suggestMcpServerName,
  type AgentMcpServer,
  type McpServerConfig,
} from "@aicodev/contracts";
import { describe, expect, it } from "vite-plus/test";

import { isAgentMcpServerInAICodev } from "./toolsSettings.logic";

const transport = { type: "http", url: "https://tracker.example/mcp", headers: [] } as const;
const agentServer = (name: string): AgentMcpServer => ({
  name,
  transport,
  valuesToEnter: [],
  dropped: [],
  sources: [],
});
const saved: McpServerConfig = { enabled: true, transport };

describe("isAgentMcpServerInAICodev", () => {
  it("recognizes the numbered name an import picks for a long or reserved name", () => {
    for (const [name, taken] of [
      ["a".repeat(60), new Set(["a".repeat(48)])],
      ["aicodev", new Set(["aicodev-2"])],
    ] as const) {
      const server = agentServer(name);
      const imported = suggestMcpServerName(name, taken);
      expect(isAgentMcpServerInAICodev(server, { [imported]: saved })).toBe(true);
      expect(
        isAgentMcpServerInAICodev(server, {
          [imported]: { ...saved, transport: { ...transport, url: "https://other.example/mcp" } },
        }),
      ).toBe(false);
    }
  });
});
