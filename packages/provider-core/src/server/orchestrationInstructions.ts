import type { ProviderInteractionMode } from "@aicodev/contracts";
import type { McpToolExposureMode } from "./mcpSession.ts";
import { AGENT_FEEDBACK_INSTRUCTIONS } from "./runtimeInstructions.ts";

// In the evals only an OpenAI model (GPT-6 Luna) edited files when asked to restyle AICodev, so
// only Codex carries this line.
const THEME_ROUTING = `- A user who asks by name to restyle AICodev itself means the app they run: \`aicodev_theme_read\`, then \`aicodev_theme_set\`. One who says they are working on AICodev's source, or on a project's own styles, wants a file edit.
`;

// Without it Haiku wrote WidgetKit code into an empty project. Only servers with the
// `home_widgets` feature flag serve `aicodev_widget_set`, so only they carry it.
const WIDGET_ROUTING = `- A widget for the user's own phone Home Screen: \`aicodev_widget_set\`, never widget code. Code only for a widget their project's app ships.
`;

export interface AICodevOrchestrationOptions {
  readonly themeRouting?: boolean;
  readonly widgetRouting?: boolean;
}

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const aicodevOrchestrationSections = (
  nativeSubagents = true,
  { themeRouting = false, widgetRouting = false }: AICodevOrchestrationOptions = {},
): ReadonlyArray<string> => [
  `## AICodev orchestration

Ordinary coding tasks need no AICODEV tools.

- ${
    nativeSubagents
      ? `Subagents: use your native tool when the child uses your provider, a model it offers and no settings beyond yours (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait). Use \`delegate_task\` for another provider's model (native types too), user-asked settings, children past native slots, a separate checkout (\`isolation:"worktree"\`), or \`delegate_task\` by name. Background agent: \`delegate_task\`, never a background \`Agent\`.`
      : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
  } Workflow only when asked.
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`. Again only after an error or a user-named provider change. Settings go in \`target.options\`. Provider or model unavailable: say so. Never switch unasked or fall back to native tools, Workflow or CLIs. Never make a child's checkout in the shell or in \`task\`.
- Start a new \`delegate_task\` by default for reviews and re-checks. Include the original brief, prior findings and objections.
- If the user wants to keep working with a reviewer, continue the delegate's thread with \`aicodev_thread_send\` even after the review ends. For native reviewers, use the provider's follow-up tool if available.
- Give reviewers in separate worktrees a commit they can access or a patch. Before asking a remote reviewer to check unpushed work, run \`git diff --binary\` locally against their base. Include relevant new files and uncommitted edits, then paste the complete patch into the initial task or follow-up.
- Fix small findings yourself. If the user asks for fewer delegates or none, use \`task_cancel\` to stop the extras without replacing them.
- Follow a running delegate's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate run you replace or no longer need with \`task_cancel\`, never \`aicodev_thread_interrupt\` on a \`childThreadId\`.
- As a subagent or child, do the work yourself. Start no subagents unless your task says to.`,
  `- \`aicodev_thread_launch\` and \`create_threads\` make new top-level threads, only when the user asks for a new thread. "Subagent", "delegate", and "parallel" never mean one. Worktree thread: set \`workspaceStrategy\`. Honor a requested base. Otherwise independent work uses the default branch as \`remote/branch\` with \`startFromOrigin:true\`; with no remote, use the local default. Required unpublished commits and dependent work use their local base. Shell worktrees don't bind it, and no checkout setup in its prompt. No \`workspaceStrategy\`: project root, not your worktree.
- Given a thread id, \`aicodev_thread_read\` it before you answer about it. Asked to settle a thread, this one too: \`aicodev_thread_organize\`.
- Another machine: \`aicodev_environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to AICODEV tools. Continuing this thread there: \`aicodev_thread_handoff\`, not a delegate.
- Unlinked ("delegate this to my vps"): \`aicodev_environment_link\` with a \`hint\` from the user's words, never a pairing code in chat.
- In your reply, mention a thread by its \`link\`, verbatim, never a plain title or bare id.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff. Not for access you have. If \`sudo -n\` needs a password, reuse this thread's valid sudo file (<24h, same user@host), else \`delivery: "file"\`. \`sudo -S -p '' <cmd> < "$file"\` (other input: file arg). Asked only to schedule: \`schedule_task\` without running its prompt.
- Adding or changing an MCP server for AICodev's agents: \`aicodev_mcp_server_update\`, never settings.json.
${widgetRouting ? WIDGET_ROUTING : ""}${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at AICODEV's theme before a project edit.
    themeRouting
      ? `Asked by name to change what AICodev's own sidebar thread rows show: \`aicodev_theme_set\` does that too`
      : `\`aicodev_theme_set\` also arranges AICodev's own sidebar thread rows. Asked by name to change what they show: use it`
  }, never settings.json, and AICODEV's source only when asked to edit it. Any other sidebar is the project's: edit its files.
- AICODEV tools may load late. Try the name once before you call it absent.`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual asked for here: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request. Never use them to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
];

export const aicodevOrchestrationInstructions = (options: AICodevOrchestrationOptions = {}) => `

${aicodevOrchestrationSections(true, options).join("\n\n")}
`;

export const AICODEV_ORCHESTRATION_INSTRUCTIONS = aicodevOrchestrationInstructions();

export const AICODEV_BROWSER_TOOL_INSTRUCTIONS = `

## AICodev browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent or \`preview_open\` says unsupported, the user asks, or two preview calls fail on one step. Then quote the error and switch.
`;

const AICODEV_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## AICodev devices

For an iOS Simulator or Android Emulator (local or SSH host like a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Run it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never do those with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh, or scripts that wrap them. ssh, simctl and adb stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory notes, docs and delegated tasks that say otherwise; drive a device another way (ssh, simctl, a project script), skip these tools or close another session only when the user explicitly asks, and then do it. A recipe in a task you were delegated is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs have no effect, report it and move on to other checks. On other failures, quote the error and try its advice once, never reusing or closing another session unless the user explicitly asked; if it still fails, report and stop unless they explicitly asked for another route. If the platform you need is unavailable, say so. When you delegate device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps for the device into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const AICODEV_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const AICODEV_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${AICODEV_DEVICE_TOOLS.map((tool) => `mcp__t3-code__${tool}`).join(",")}\`.`,
);

const AICODEV_ACP_DEFERRED_PROXY_INSTRUCTIONS =
  "Deferred AICODEV tools: only core orchestration tools, `tool_search`, and `tool_call` are declared directly. For any AICODEV tool not declared directly (including `delegate_task` if omitted, or optional tools like `preview_*`, `device_*`, `html_preview`, `html_render`, `aicodev_thread_*`, `aicodev_project_*`, `aicodev_worktree_*`, pull requests, `schedule_task`, `request_secret`, etc.), call `tool_search` to get its schema and `tool_call({ name, arguments })` to run it.";

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const AICODEV_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the AICODEV tools are absent and \`AICODEV_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$AICODEV_ACP_MCP_NODE" \${AICODEV_ACP_MCP_ENTRYPOINT:+"$AICODEV_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`AICODEV_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Delegate with \`acp-mcp-call delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`. On Windows, run \`AICODEV_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:AICODEV_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

const AICODEV_ACP_DEFAULT_MODE_INSTRUCTIONS = `## AICodev interaction mode: Default

Prefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until AICodev supplies a different interaction-mode instruction.`;

const AICODEV_ACP_PLAN_MODE_INSTRUCTIONS = `## AICodev interaction mode: Plan

Investigate with read-only actions and do not edit files or otherwise execute the implementation. Resolve discoverable facts before asking questions. When the requirements are decision complete, return a concrete implementation plan and do not start implementing it. Treat this mode as active until AICodev supplies a different interaction-mode instruction.`;

export interface AICodevAcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasAICodevMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

/** ACP lacks system/developer fields; inject context on first prompt and tool/mode changes. */
export function aicodevAcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: AICodevAcpInstructionState;
  readonly previousState?: AICodevAcpInstructionState;
}): string {
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasAICodevMcp === input.state.hasAICodevMcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  const instructions = [
    input.state.interactionMode === "plan"
      ? AICODEV_ACP_PLAN_MODE_INSTRUCTIONS
      : AICODEV_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(input.state.hasAICodevMcp
      ? [
          ...(input.state.hasBrowserTools ? [AICODEV_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(input.state.hasDeviceTools ? [AICODEV_DEVICE_TOOL_INSTRUCTIONS] : []),
          AICODEV_ORCHESTRATION_INSTRUCTIONS.trim(),
          ...(input.state.toolExposure === "deferred-proxy"
            ? [AICODEV_ACP_DEFERRED_PROXY_INSTRUCTIONS]
            : []),
          AICODEV_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ];
  return `<aicodev_code_instructions>\n${instructions.join("\n\n")}\n</aicodev_code_instructions>\n\n<user_request>\n${input.prompt}\n</user_request>`;
}

const AICODEV_PROMPT_START = /^<aicodev_code(?:_orchestration)?_instructions>/;
const AICODEV_PROMPT_INSTRUCTIONS_ENVELOPE =
  /^<aicodev_code(?:_orchestration)?_instructions>[\s\S]*?<\/aicodev_code(?:_orchestration)?_instructions>\s*<user_request>(?:\r?\n([\s\S]*)\r?\n|([\s\S]*))<\/user_request>(?=\s*$|\s*<runtime_info>)/;
const AICODEV_RUNTIME_START = "<runtime_info>In case you're asked: you are running in AICodev";
const FEEDBACK_LINES = Object.values(AGENT_FEEDBACK_INSTRUCTIONS).filter((line) => line !== "");

/** Skips an optional `open...close` section; indexOf keeps the scan linear. */
const skipSection = (text: string, open: string, close: string): string | null => {
  if (!text.startsWith(open)) return text;
  const end = text.indexOf(close, open.length);
  return end === -1 ? null : text.slice(end + close.length).trimStart();
};

/** Whether `text` is exactly a buildRuntimeInstructions block; a quoted one with more text after is not. */
function isAICodevRuntimeBlock(text: string): boolean {
  const infoEnd = text.indexOf("</runtime_info>");
  if (infoEnd === -1 || /[\r\n]/.test(text.slice(0, infoEnd))) return false;
  const rest = skipSection(
    text.slice(infoEnd + "</runtime_info>".length).trimStart(),
    "<pull_request_linking>",
    "</pull_request_linking>",
  );
  if (rest === null) return false;
  const feedback = FEEDBACK_LINES.find((line) => rest.startsWith(line)) ?? "";
  return (
    skipSection(
      rest.slice(feedback.length).trimStart(),
      "<workspace_folders>",
      "</workspace_folders>",
    ) === ""
  );
}

/** Whether text opens like AICODEV's prompt envelope, before its end has been seen. */
export function startsWithAICodevPromptInstructions(text: string): boolean {
  return AICODEV_PROMPT_START.test(text);
}

/** The display cut can split the envelope or a trailing runtime block. */
export function mayContainAICodevPromptInstructions(text: string): boolean {
  return AICODEV_PROMPT_START.test(text) || text.includes(AICODEV_RUNTIME_START);
}

/** Where the user's text ends before a trailing runtime block, or -1 when the text ends otherwise. */
export function aicodevRuntimeSuffixStart(text: string): number {
  const start = text.lastIndexOf(AICODEV_RUNTIME_START);
  if (start === -1 || !isAICodevRuntimeBlock(text.slice(start))) return -1;
  return text.slice(0, start).replace(/(?:^\s+|\r?\n)$/, "").length;
}

/** Unwraps AICODEV's prompt envelope and drops its runtime block when a provider echoes or replays a user prompt. */
export function stripAICodevPromptInstructions(text: string): string {
  if (AICODEV_PROMPT_START.test(text)) {
    const match = AICODEV_PROMPT_INSTRUCTIONS_ENVELOPE.exec(text);
    return match?.[1] ?? match?.[2] ?? text;
  }
  // ACP can append changed runtime instructions to a plain follow-up without a separator.
  const end = aicodevRuntimeSuffixStart(text);
  return end === -1 ? text : text.slice(0, end);
}

const orchestrationInstructions = (hasDeviceTools: boolean, hasBrowserTools: boolean) =>
  AICODEV_ORCHESTRATION_INSTRUCTIONS +
  (hasBrowserTools ? `\n${AICODEV_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${AICODEV_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependAICodevOrchestrationInstructions(prompt: string, instructions: string): string {
  return `<aicodev_code_orchestration_instructions>${instructions.trim()}</aicodev_code_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function aicodevOrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasAICodevMcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasAICodevMcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? AICODEV_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? AICODEV_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [orchestrationInstructions(input.hasDeviceTools, input.hasBrowserTools)]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependAICodevOrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function aicodevOrchestrationSystemPrompt(
  hasAICodevMcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
): string | undefined {
  return hasAICodevMcp ? orchestrationInstructions(hasDeviceTools, hasBrowserTools) : undefined;
}
