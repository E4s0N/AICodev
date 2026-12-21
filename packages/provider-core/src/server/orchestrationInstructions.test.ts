import { assert, describe, it } from "@effect/vitest";

import {
  AICODEV_BROWSER_TOOL_INSTRUCTIONS,
  AICODEV_DEVICE_TOOL_INSTRUCTIONS,
  AICODEV_ORCHESTRATION_INSTRUCTIONS,
  aicodevAcpPromptWithInstructions,
  aicodevOrchestrationPrompt,
  aicodevOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("AICodev device instructions", () => {
  it.each([
    ["device", "## aicodev devices"],
    ["browser", "## aicodev browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        aicodevOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasAICodevMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? AICODEV_DEVICE_TOOL_INSTRUCTIONS
          : AICODEV_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        aicodevOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(aicodevOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(aicodevOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, AICODEV_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      aicodevOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasAICodevMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), AICODEV_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasAICodevMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = aicodevAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = aicodevAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## aicodev browser"), hasBrowserTools);
      assert.equal(
        aicodevAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        aicodevAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## aicodev browser",
      );
    }
    assert.include(withDevices, AICODEV_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      aicodevAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      aicodevAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## aicodev devices",
    );
    const withProxy = aicodevAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(aicodevAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
