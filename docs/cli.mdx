# CLI reference (`aicodev`)

The `aicodev` command runs and manages AICodev servers, background services, remote access, threads, workflows, and diagnostics. Run `aicodev --help` or `aicodev <command> --help` for full flags.

See [Install AICodev](/docs/install#command-line) for installation (`curl -fsSL https://aicodev.cn/install.sh | sh`, `irm https://aicodev.cn/install.ps1 | iex`, or `npx @aicodev/cli@latest`).

## Running and connecting

| Command                            | Description                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `aicodev [path]` / `aicodev start` | Start a foreground server and open the web app (optionally in a project directory).                                                   |
| `aicodev serve`                    | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                          |
| `aicodev app [path]`               | Open a directory as a project/thread in the running desktop app.                                                                      |
| `aicodev up`                       | Interactive setup for remote access (AICodev Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `aicodev connect`                  | Manage AICodev Connect (`aicodev connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                |
| `aicodev status`                   | Show how other devices can reach this host (`--json`).                                                                                |
| `aicodev pair`                     | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                         |

## Background service and updates

| Command                    | Description                                                                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aicodev service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](/docs/background-service). |
| `aicodev update [version]` | Update `aicodev` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                               |
| `aicodev install`          | Install this version as the `aicodev` command. To install the background service, run `aicodev service install`.                                    |
| `aicodev uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.aicodev/userdata` and `service.env`).                                   |

## Threads, projects, and workflows

| Command            | Description                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aicodev thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](/docs/outside-agents#host-scripts-aicodev-thread). |
| `aicodev project`  | Manage projects on the host (e.g. `aicodev project add <path> --track <folder>`).                                                                                                                                               |
| `aicodev workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](/docs/workflows).                                                          |

## Environments, auth, themes, and policy

| Command               | Description                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `aicodev environment` | Name this environment on every device (`aicodev environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `aicodev auth`        | Manage pairing codes, sessions, and AICodev Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `aicodev theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](/docs/appearance#environment-themes).                                                                        |
| `aicodev policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](/docs/managed-policy) (`check`, `show`, `settings`, `templates`).                                                  |

## Diagnostics and maintenance

| Command                 | Description                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `aicodev doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `aicodev browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `aicodev browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `aicodev trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `aicodev triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the AICodev triage playbook.               |
| `aicodev feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
