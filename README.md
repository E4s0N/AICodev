# AICodev

An independent, unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). Not affiliated with, endorsed by, or maintained by T3 Tools, Inc. See [TRADEMARK.md](TRADEMARK.md) for AICodev branding and fork guidance.

[Website](https://aicodev.cn) · [Documentation](https://aicodev.cn/docs) · [Releases](https://github.com/E4s0N/AICodev/releases)

![AICodev](assets/prod/logo.svg)

## What you get

- **Your subscriptions.** AICodev does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [AICodev Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Install

### Desktop app

[Download AICodev](https://aicodev.cn/download) for macOS, Windows, or Linux. See [building from source](docs/operations/00_development.md#first-checkout) for local builds.

### Command line

This installs the `aicodev` command. Run `aicodev` to start the server and open the web app.

```bash
curl -fsSL https://aicodev.cn/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://aicodev.cn/install.ps1 | iex
```

### Phone

Build the [mobile client](./apps/mobile/README.md) from source. Then follow [remote access](./docs/user/remote-access.md) to connect it to your computer.

### Sign in to an agent

AICodev needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install AICodev](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built AICodev because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/E4s0N/AICodev/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The [MIT license](LICENSE) covers the source code. See [TRADEMARK.md](TRADEMARK.md) for AICodev branding guidelines and upstream attribution.
