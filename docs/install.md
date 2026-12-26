# Install AICodev

AICodev runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install AICodev on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch AICodev first and set up providers from the [Welcome page](/docs/welcome-page) or **Settings → Providers**.

## Command line

Install the `aicodev` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://aicodev.cn/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://aicodev.cn/install.ps1 | iex
```

Set `AICODEV_CHANNEL=nightly` for nightly builds or `AICODEV_VERSION=<ver>` to pin a version.

| Task                          | Command                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Start server and open web app | `aicodev` (or `aicodev ./my-project`)                                        |
| Start server without browser  | `aicodev serve`                                                              |
| Set up remote access          | `aicodev up` ([Remote access](/docs/remote-access))                           |
| Run in the background         | `aicodev service install` ([Background service](/docs/background-service))    |
| Update                        | `aicodev update`                                                             |
| Reclaim database space        | `aicodev doctor` ([Details](/docs/background-service#reclaim-database-space)) |
| Uninstall                     | `aicodev uninstall`                                                          |

If `aicodev` reports a server is already running, connect with `aicodev pair` or pass a separate `--base-dir`. Run `aicodev --help` for all commands.

### Intel Macs

There is no standalone `aicodev` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/E4s0N/AICodev/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/E4s0N/AICodev
cd AICodev && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Choose your installer on the [download page](https://aicodev.cn/download).

- **Ubuntu and Debian**: Install the `.deb` package. AICodev asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./aicodev-*.AppImage && ./aicodev-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage. On Ubuntu or Debian, you can also install the `.deb` and use its launcher.

### The `aicodev` command

The desktop app bundles `aicodev` and sets it up on first launch (manage anytime under **Settings → About → aicodev command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `aicodev app` (or `aicodev app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). AICodev manages its own server runtime inside WSL automatically.

## Mobile app

Build the [mobile client](https://github.com/E4s0N/AICodev/tree/main/apps/mobile) from source. The mobile app connects to a server on another machine via [remote access](/docs/remote-access).

- Store builds work with both Stable and Nightly servers. Optional Android beta APKs are under [Android beta releases](https://github.com/E4s0N/AICodev/releases?q=android-beta-).
- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](/docs/providers-codex)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](/docs/providers-claude)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](/docs/providers-grok)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](/docs/providers-antigravity) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](/docs/providers-opencode)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](/docs/providers-kiro)               |
| **Pi**           | Install [Pi](/docs/providers-pi) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](/docs/providers-pi)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](/docs/providers-muse)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](/docs/providers-fx)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](/docs/providers-acp)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during AICodev's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
AICODEV_CODEX_PROBE_TIMEOUT_MS=60000 AICODEV_CLAUDE_PROBE_TIMEOUT_MS=60000 aicodev serve
```

| Provider     | Environment variable                    |
| ------------ | --------------------------------------- |
| Codex        | `AICODEV_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `AICODEV_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `AICODEV_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `AICODEV_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `AICODEV_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `AICODEV_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `AICODEV_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `AICODEV_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `AICODEV_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `AICODEV_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](/docs): overview of how AICodev works.
- [Working with threads](/docs/thread-sidebar): start tasks and organize parallel work.
- [Permission modes](/docs/permission-modes): control when agents ask before acting.
- [Remote access](/docs/remote-access): connect from another device.
- [Updating AICodev](/docs/updating): keep apps, servers, and providers up to date.
