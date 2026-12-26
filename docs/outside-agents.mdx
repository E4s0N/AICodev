# Outside agents

Connect external agents (Claude Code or Codex in your terminal, ChatGPT, or any OAuth-capable MCP client) to your AICodev environment over MCP to read projects/threads, launch and message threads, and monitor events.

## Quick setup

Open the command palette (`Cmd/Ctrl+K`) and run **Use AICodev in another app (MCP)** (or open **Settings → Sharing & access**), pick your app, and follow the prompts.

- Cloud assistants (like ChatGPT or Claude) require **AICodev Connect** enabled on the environment.
- To also reach other machines through the same connection, [link them](/docs/remote-access#link-another-environment).
- On a headless host, run `aicodev mcp url` to print the running server's MCP endpoint. Use `aicodev mcp url --json` to also see whether the URL uses AICodev Connect.
- To copy the raw MCP endpoint (`https://<environment-address>/mcp`) of the machine you are on, use **MCP URL** in **Settings → Sharing & access**: it is the AICodev Connect address when the tunnel is on, otherwise a `localhost` or `https://` address. For a saved remote environment, open its menu in **Settings → Environments → Copy MCP URL**. OAuth requires `https://` or `localhost` (plain `http://` LAN/Tailscale addresses cannot complete OAuth).

### CLI clients and ChatGPT

- **Claude Code**:
  ```sh
  claude mcp add --transport http aicodev https://<environment-address>/mcp
  claude mcp login aicodev   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add aicodev --url https://<environment-address>/mcp
  codex mcp login aicodev    # add --no-browser on headless hosts
  ```
- **ChatGPT / other OAuth MCP clients**: Add a custom remote MCP server pointing to `https://<environment-address>/mcp` with **OAuth** authentication (no client ID or secret needed).

## Approve access and permissions

The first time an outside agent connects, approve its sign-in page (via your AICodev Connect account, an already-authorized browser, or a one-time pairing code from **Settings → Sharing & access** / `aicodev auth pairing create`).

- **Read only**: Inspect projects, threads, providers, and models.
- **Supervised → Full access**: Also launch, message, and stop threads up to the granted permission mode. Managing [workflow runs](/docs/workflows) or using approval-skipping agent modes requires **Full access** (or your policy's maximum mode).
- Sign-ins last **30 days**; revoke anytime in **Settings → Sharing & access**.

## Available tools and limits

Tools that act as a running AICodev thread (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `preview_*`, `device_*`, `aicodev_worktree_handoff`) only work for agents running **inside** AICodev.

- Use `aicodev_thread_launch` + `aicodev_thread_wait` / `aicodev_thread_read` to run and follow work.
- Pass `projectId` or `threadId` explicitly (or `allProjects: true` on `aicodev_thread_list`).
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones buffered in memory) for turn, approval, guest, PR watch, and workflow events. For local webhook testing, set `AICODEV_MCP_WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1` on the server.

## Host scripts (`aicodev thread`)

On the server machine itself, drive threads directly without OAuth:

```sh
id=$(aicodev thread start . "Find why the tests are slow")
aicodev thread send "$id" "Now fix it" --wait
aicodev thread show "$id"
aicodev thread configure "$id" --provider codex --model gpt-5.5
aicodev thread list
```

- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the thread ID.
- `aicodev thread configure` prints a thread's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `aicodev_thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- `aicodev thread list` shows a thread that asked a question as `needs input`. `aicodev thread send` answers that question instead of queuing a new turn.
