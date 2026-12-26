# Project configuration (`aicodev.json`) and actions

Check an `aicodev.json` file into your repository root to share project actions (setup, dev, test, and cleanup scripts), worktree defaults, icons, and multi-repo settings with everyone opening the repo in AICodev.

## Inheritance order

Settings that `aicodev.json` can declare resolve in this order (first non-inherited value wins):

1. **Project override** in Settings
2. **Environment setting** in Settings
3. **`aicodev.json`** in the repository
4. **Built-in default**

## Schema reference

Add `"$schema": "https://aicodev.cn/schema/aicodev.json"` for editor autocomplete and validation:

```json
{
  "$schema": "https://aicodev.cn/schema/aicodev.json",
  "iconPath": "assets/logo.svg",
  "defaultThreadEnvMode": "worktree",
  "worktreeSubmodules": "top-level",
  "worktreeSparsePatternsPath": ".aicodev/sparse-checkout",
  "ignoreRepositories": ["vendor/big"],
  "scripts": [
    {
      "name": "Setup",
      "command": "pnpm install",
      "icon": "configure",
      "runOnWorktreeCreate": true,
      "async": false
    },
    {
      "name": "Dev",
      "command": "pnpm dev",
      "icon": "play",
      "previewUrl": "http://localhost:3000",
      "autoOpenPreview": true,
      "stopOnSettle": true
    },
    {
      "name": "Clean",
      "command": "cargo clean",
      "icon": "build",
      "runOnSettle": true
    }
  ]
}
```

### Top-level fields

| Field                        | Values / Description                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iconPath`                   | Workspace-relative path to a project icon (checked before auto-detected icons).                                                                                                               |
| `defaultThreadEnvMode`       | `"local"` or `"worktree"` — default workspace mode for new threads.                                                                                                                           |
| `worktreeSubmodules`         | `"recursive"` (default), `"top-level"`, or `"none"`.                                                                                                                                          |
| `worktreeSparsePatternsPath` | Repo-relative path to a Git sparse-checkout pattern file (non-cone syntax; Git 2.35+).                                                                                                        |
| `ignoreRepositories`         | Repo-relative paths to exclude in [multi-repo projects](/docs/multi-repo-projects).                                                                                                            |
| `worktreeLayout`             | Custom `{ "create": "...", "remove": "..." }` commands for multi-repo or custom worktrees (requires approval; see [Custom worktree layout](/docs/multi-repo-projects#custom-worktree-layout)). |
| `scripts`                    | Up to 50 project actions (see below).                                                                                                                                                         |

## Project actions (`scripts`)

Import `aicodev.json` scripts or define local actions in **Settings → Projects → Actions** (run them from the thread details panel, command palette, or [keybindings](/docs/keybindings) via `script.<id>.run`).

| Field                 | Description                                                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                | Display name in the actions menu.                                                                                                                                                             |
| `command`             | Shell command run in a AICodev terminal at the project root.                                                                                                                                  |
| `icon`                | `"play"` (default), `"test"`, `"lint"`, `"configure"`, `"build"`, or `"debug"`.                                                                                                               |
| `runOnWorktreeCreate` | Runs automatically when a new worktree is created. Skipped for agent-initiated worktrees below **Full access**.                                                                               |
| `async`               | For `runOnWorktreeCreate` only: `true` (default) starts the agent immediately; `false` waits for the script to finish first.                                                                  |
| `stopOnSettle`        | Stops this action's terminal and child processes when its thread settles.                                                                                                                     |
| `runOnSettle`         | Runs in the thread's worktree whenever the thread settles (skipped in main checkouts). Settle scripts run one at a time across the server. Terminal closes on success, stays open on failure. |
| `previewUrl`          | Opens this URL in the in-app browser when the script runs (desktop only).                                                                                                                     |
| `autoOpenPreview`     | Automatically opens the browser panel at `previewUrl` on script start.                                                                                                                        |

> Note: In multi-repo projects, only the project folder's `aicodev.json` is read—nested repo `aicodev.json` files are ignored.

### Start a project from Remote

On a connected desktop host, **Remote** looks for a project window or a running development server. With terminal access, opening Remote can execute project code before you approve window sharing. Use it only with projects you trust.

For a custom command or a monorepo, add a **Remote** action in project settings or in the checkout's `aicodev.json`. Set `previewUrl` for a specific web page. Omit it for a desktop app.

```json
{
  "scripts": [
    {
      "name": "Remote",
      "command": "pnpm --filter frontend dev",
      "previewUrl": "http://localhost:5173/"
    }
  ]
}
```

If no Remote action exists, AICodev looks for a preview action or a development script, then checks for familiar project files such as Wails, Tauri and Node manifests. Install the project's dependencies and development tools on the host first. The command runs in the selected thread's worktree or the project root. Ending the preview closes the terminal it started and leaves previously running apps alone.
